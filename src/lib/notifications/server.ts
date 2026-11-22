import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { sendNotification, setVapidDetails } from 'web-push'

import type { Database } from '@/types/database'

/**
 * Web Push のサーバ側の共通処理（API ルート専用。クライアントから import しないこと）。
 *
 * 必要な環境変数（.env.example を参照）:
 *   NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT
 *   SUPABASE_SERVICE_ROLE_KEY（RLS を通らず全ユーザーの購読・枠を読む。サーバにだけ置く）
 *   CRON_SECRET（定期実行 /api/push/dispatch の認証）
 */

export interface PushPayload {
  title: string
  body: string
  /** タップしたときに開く画面 */
  url?: string
  /** 同じ tag の通知は上書きされる */
  tag?: string
}

export type ServiceClient = SupabaseClient<Database>

/** 設定が揃っていないとき、足りない環境変数の名前を返す */
export function missingPushConfig(): string[] {
  const required = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'NEXT_PUBLIC_VAPID_PUBLIC_KEY',
    'VAPID_PRIVATE_KEY',
    'VAPID_SUBJECT',
  ]
  return required.filter((name) => !process.env[name])
}

let vapidReady = false
function ensureVapid(): void {
  if (vapidReady) return
  setVapidDetails(
    process.env.VAPID_SUBJECT!,
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  )
  vapidReady = true
}

/** service role のクライアント。RLS を通らないので、ユーザーの入力で絞り込む前に使わないこと */
export function serviceClient(): ServiceClient {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  )
}

/** Authorization: Bearer のアクセストークンからサインイン中のユーザー ID を確かめる。無効なら null */
export async function userIdFromRequest(request: Request): Promise<string | null> {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]
  if (!token) return null
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await anon.auth.getUser(token)
  return error || !data.user ? null : data.user.id
}

/**
 * ユーザーの全端末に送る。購読が失効している（404 / 410）端末の購読は削除する。
 * 送れた端末数と失敗した端末数を返す
 */
export async function sendToUser(
  client: ServiceClient,
  userId: string,
  payload: PushPayload,
): Promise<{ sent: number; failed: number }> {
  ensureVapid()
  const { data: subs } = await client.from('push_subscriptions').select('*').eq('user_id', userId)
  let sent = 0
  let failed = 0
  const body = JSON.stringify(payload)
  for (const sub of subs ?? []) {
    try {
      await sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        body,
        { TTL: 60 * 30, urgency: 'high' },
      )
      sent++
    } catch (err) {
      failed++
      const status = (err as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) {
        await client.from('push_subscriptions').delete().eq('id', sub.id)
      }
    }
  }
  return { sent, failed }
}
