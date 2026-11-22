import { db } from '@/lib/db'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettingsValues,
} from '@/lib/notifications/settings'

/** 通知設定。行が無いときは既定値（通知オフ）。id は行がある場合だけ */
export interface LoadedNotificationSettings {
  id: string | null
  values: NotificationSettingsValues
}

/**
 * 通知設定を読む。ローカルDBには今のユーザーの行だけが入っている（1ユーザー1行）。
 * 古い行や同期前の行でカラムが欠けていても、既定値で補う。
 */
export async function loadNotificationSettings(): Promise<LoadedNotificationSettings> {
  const row = (await db.notification_settings.toArray())[0]
  if (!row) return { id: null, values: { ...DEFAULT_NOTIFICATION_SETTINGS } }
  const d = DEFAULT_NOTIFICATION_SETTINGS
  return {
    id: row.id,
    values: {
      master_enabled: row.master_enabled ?? d.master_enabled,
      timezone: row.timezone ?? d.timezone,
      pre_shoot_enabled: row.pre_shoot_enabled ?? d.pre_shoot_enabled,
      pre_shoot_timings: (row.pre_shoot_timings ?? d.pre_shoot_timings) as NotificationSettingsValues['pre_shoot_timings'],
      day_before_time: row.day_before_time ?? d.day_before_time,
      during_enabled: row.during_enabled ?? d.during_enabled,
      during_timings: (row.during_timings ?? d.during_timings) as NotificationSettingsValues['during_timings'],
      gps_return_alert: row.gps_return_alert ?? d.gps_return_alert,
      return_buffer_minutes: row.return_buffer_minutes ?? d.return_buffer_minutes,
      walking_speed_m_per_min: row.walking_speed_m_per_min ?? d.walking_speed_m_per_min,
    },
  }
}
