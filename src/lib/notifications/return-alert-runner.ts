import { db, getMeta, setMeta } from '@/lib/db'
import { updateRow } from '@/lib/sync/mutations'
import { slotEndMs } from '@/lib/slot-time'

import {
  checkReturnLimit,
  googleMapsDirectionsUrl,
  isReturnAlertEnabled,
  type LatLng,
} from './return-alert'

/**
 * 戻り限界アラートの確認（画面を開いている間、定期的に呼ぶ）。
 *
 * ブラウザはバックグラウンドで位置情報を取れないので、アプリを開いている間に確認する。
 * 通知や位置取得は引数で渡すので、ここは判定の流れだけを持つ。
 */

/** 撮影開始からこの時間内に取れた現在地を、基準地点（撮影開始時の位置）として覚える */
export const BASE_CAPTURE_WINDOW_MS = 15 * 60_000

const baseKey = (slotId: string) => `gps-base:${slotId}`

export interface ReturnAlertDeps {
  nowMs: number
  /** 現在地。取れなければ null（許可されていない、圏外など） */
  getPosition: () => Promise<LatLng | null>
  /** 通知を出す。出せたら true */
  notify: (title: string, body: string, url: string) => Promise<boolean>
}

/** 通知した枠の数を返す */
export async function runReturnAlertCheck({ nowMs, getPosition, notify }: ReturnAlertDeps): Promise<number> {
  const settings = (await db.notification_settings.toArray())[0]
  if (!settings?.master_enabled || !settings.gps_return_alert) return 0

  const slots = (await db.slots.toArray()).filter(
    (s) =>
      !s.deleted_at &&
      !s.return_alert_sent_at &&
      // 予約から作った枠のローカル行は shoot_status を持たないことがある（未設定は予定として扱う）
      (s.shoot_status ?? 'planned') === 'planned' &&
      new Date(s.start_at).getTime() <= nowMs &&
      slotEndMs(s) > nowMs,
  )
  if (slots.length === 0) return 0

  let current: LatLng | null | undefined
  let alerted = 0
  for (const slot of slots) {
    const session = await db.sessions.get(slot.session_id)
    if (!session || session.deleted_at || (session.status !== 'confirmed' && session.status !== 'done')) continue

    const venue = session.venue_id ? await db.venues.get(session.venue_id) : undefined
    const enabled = isReturnAlertEnabled({
      settingEnabled: true,
      override: session.gps_return_alert_override,
      venue: venue && !venue.deleted_at ? { kind: venue.kind, requires_return_alert: venue.requires_return_alert ?? false } : null,
    })
    if (!enabled) continue

    current ??= await getPosition()
    if (!current) continue

    // 基準地点: 撮影開始時の現在地 → 取れていなければ集合場所の座標
    let base = await getMeta<LatLng>(baseKey(slot.id))
    if (!base && nowMs - new Date(slot.start_at).getTime() <= BASE_CAPTURE_WINDOW_MS) {
      base = current
      await setMeta(baseKey(slot.id), base)
    }
    if (!base && session.meeting_lat != null && session.meeting_lng != null) {
      base = { lat: session.meeting_lat, lng: session.meeting_lng }
    }
    if (!base) continue

    const check = checkReturnLimit({
      current,
      base,
      endMs: slotEndMs(slot),
      nowMs,
      bufferMinutes: settings.return_buffer_minutes ?? 5,
      walkingSpeedMPerMin: settings.walking_speed_m_per_min ?? 80,
    })
    if (!check.shouldAlert) continue

    const shown = await notify(
      '戻り限界です',
      `${session.title}: 基準地点まで徒歩で約${Math.ceil(check.returnMinutes)}分、終了まであと約${Math.floor(check.remainingMinutes)}分です。タップで経路を開きます`,
      googleMapsDirectionsUrl(current, base),
    )
    if (!shown) continue
    // 同じ枠で連投しない
    await updateRow('slots', slot.id, { return_alert_sent_at: new Date(nowMs).toISOString() })
    alerted++
  }
  return alerted
}
