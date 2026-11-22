import { db } from '@/lib/db'
import { sanitizeSettings, type NotificationSettingsValues } from '@/lib/notifications/settings'
import { createRow, updateRow } from '@/lib/sync/mutations'

/**
 * 通知設定を保存する。行が無ければ作る（1ユーザー1行。サーバも user_id が一意）。
 * DB の制約に収まるよう、保存前に値を整える。
 */
export async function saveNotificationSettings(
  userId: string,
  input: NotificationSettingsValues,
): Promise<void> {
  const values = sanitizeSettings(input)
  const existing = (await db.notification_settings.toArray())[0]
  if (existing) {
    await updateRow('notification_settings', existing.id, values)
    return
  }
  await createRow('notification_settings', { user_id: userId, ...values })
}

/**
 * 戻り限界アラートの予約ごとの設定。
 * override は true（常に ON）/ false（常に OFF）/ null（自動判定）。
 * coords は集合場所の座標。null で消す。undefined なら座標は変えない。
 */
export async function saveReturnAlertSettings(
  sessionId: string,
  { override, coords }: { override: boolean | null; coords?: { lat: number; lng: number } | null },
): Promise<void> {
  const session = await db.sessions.get(sessionId)
  if (!session || session.deleted_at) throw new Error('撮影が見つかりませんでした')
  if (coords && (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng) || Math.abs(coords.lat) > 90 || Math.abs(coords.lng) > 180)) {
    throw new Error('座標が正しくありません')
  }
  await updateRow('sessions', sessionId, {
    gps_return_alert_override: override,
    ...(coords === undefined
      ? {}
      : { meeting_lat: coords?.lat ?? null, meeting_lng: coords?.lng ?? null }),
  })
}
