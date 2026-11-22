import { NextResponse } from 'next/server'

import { computeDueNotifications, type ScheduleSlot } from '@/lib/notifications/schedule'
import { missingPushConfig, sendToUser, serviceClient } from '@/lib/notifications/server'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationKind,
  type NotificationSettingsValues,
} from '@/lib/notifications/settings'

/**
 * 撮影前通知・撮影中通知の定期配信。5分おきなどに呼ぶ（外部の定期実行から GET）。
 *
 * 呼ぶたびに、通知を有効にしているユーザーの「これから〜今」の枠を読み、今送るべき通知を計算して送る
 * （lib/notifications/schedule.ts）。送る前に notification_deliveries へ記録して、同じ枠・同じ種類の二重送信を防ぐ。
 * 認証は CRON_SECRET（Authorization: Bearer）。Vercel Cron は設定すると自動でこのヘッダを付ける。
 */

export const dynamic = 'force-dynamic'

/** 開始の何時間先までの枠を対象にするか（前日通知を含められる長さ） */
const LOOKAHEAD_MS = 36 * 60 * 60_000
/** 終了後に残す余裕（延長で終了が後ろへずれた枠を拾うため、開始から数えた過去側の幅） */
const LOOKBACK_MS = 6 * 60 * 60_000

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const missing = missingPushConfig()
  if (missing.length > 0) {
    return NextResponse.json({ error: 'プッシュ通知がサーバで設定されていません', missing }, { status: 503 })
  }

  const client = serviceClient()
  const nowMs = Date.now()

  const { data: settingsRows, error: settingsError } = await client
    .from('notification_settings')
    .select('*')
    .eq('master_enabled', true)
  if (settingsError) return NextResponse.json({ error: settingsError.message }, { status: 500 })
  const users = settingsRows ?? []
  if (users.length === 0) return NextResponse.json({ users: 0, sent: 0 })

  const { data: slotRows, error: slotError } = await client
    .from('slots')
    .select('id, user_id, session_id, start_at, planned_minutes, extended_minutes, shoot_status')
    .in('user_id', users.map((u) => u.user_id))
    .is('deleted_at', null)
    .is('hidden_at', null)
    .eq('shoot_status', 'planned')
    .gte('start_at', new Date(nowMs - LOOKBACK_MS).toISOString())
    .lte('start_at', new Date(nowMs + LOOKAHEAD_MS).toISOString())
  if (slotError) return NextResponse.json({ error: slotError.message }, { status: 500 })
  const slots = slotRows ?? []
  if (slots.length === 0) return NextResponse.json({ users: users.length, sent: 0 })

  const { data: sessionRows } = await client
    .from('sessions')
    .select('id, title, status')
    .in('id', [...new Set(slots.map((s) => s.session_id))])
    .is('deleted_at', null)
  const sessions = new Map((sessionRows ?? []).map((s) => [s.id, { title: s.title, status: s.status as string }]))

  const { data: deliveries } = await client
    .from('notification_deliveries')
    .select('slot_id, kind')
    .in('slot_id', slots.map((s) => s.id))
  const sent = new Set((deliveries ?? []).map((d) => `${d.slot_id}:${d.kind}`))

  let total = 0
  for (const row of users) {
    const settings = { ...DEFAULT_NOTIFICATION_SETTINGS, ...row } as NotificationSettingsValues
    const mine = slots.filter((s) => s.user_id === row.user_id) as (ScheduleSlot & { user_id: string })[]
    const due = computeDueNotifications({ settings, slots: mine, sessions, sent, nowMs })

    for (const n of due) {
      // 先に記録して、同時に走った別の実行が同じ通知を送らないようにする（(slot_id, kind) が一意）
      const { data: claimed } = await client
        .from('notification_deliveries')
        .upsert(
          { user_id: row.user_id, slot_id: n.slotId, kind: n.kind as NotificationKind },
          { onConflict: 'slot_id,kind', ignoreDuplicates: true },
        )
        .select('id')
      if (!claimed || claimed.length === 0) continue

      const result = await sendToUser(client, row.user_id, {
        title: n.title,
        body: n.body,
        url: '/',
        tag: `${n.slotId}:${n.kind}`,
      })
      // 届いた端末が1つも無いなら記録を戻し、次の実行で再送できるようにする（購読が無い場合も戻る）
      if (result.sent === 0) {
        await client.from('notification_deliveries').delete().eq('slot_id', n.slotId).eq('kind', n.kind)
      } else {
        total++
      }
    }
  }
  return NextResponse.json({ users: users.length, sent: total })
}
