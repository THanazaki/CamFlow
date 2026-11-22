/**
 * 通知設定の型・既定値・選択肢。
 * 画面（通知設定）、同期（notification_settings）、サーバの配信（/api/push/dispatch）で共通に使う。
 */

/** 撮影前通知のタイミング */
export const PRE_SHOOT_TIMINGS = [
  { key: 'day_before', label: '前日（指定時刻）' },
  { key: 'before_60', label: '開始60分前' },
  { key: 'before_15', label: '開始15分前' },
  { key: 'before_5', label: '開始5分前' },
  { key: 'at_start', label: '開始時刻ちょうど' },
] as const

/** 撮影中通知（残り時間）のタイミング。half は撮影枠の長さの半分が過ぎたとき */
export const DURING_TIMINGS = [
  { key: 'end_15', label: '終了15分前' },
  { key: 'end_10', label: '終了10分前' },
  { key: 'end_5', label: '終了5分前' },
  { key: 'half', label: '撮影時間の半分が経過' },
] as const

export type PreShootTiming = (typeof PRE_SHOOT_TIMINGS)[number]['key']
export type DuringTiming = (typeof DURING_TIMINGS)[number]['key']
export type NotificationKind = PreShootTiming | DuringTiming

export const NOTIFICATION_KINDS: readonly NotificationKind[] = [
  ...PRE_SHOOT_TIMINGS.map((t) => t.key),
  ...DURING_TIMINGS.map((t) => t.key),
]

/** 通知設定。DB の notification_settings と同じ項目（id / user_id / 日時を除く） */
export interface NotificationSettingsValues {
  master_enabled: boolean
  timezone: string
  pre_shoot_enabled: boolean
  pre_shoot_timings: PreShootTiming[]
  day_before_time: string
  during_enabled: boolean
  during_timings: DuringTiming[]
  gps_return_alert: boolean
  return_buffer_minutes: number
  walking_speed_m_per_min: number
}

/** 行が無いときの設定。通知は端末の許可を取るまでオフ（DB の既定値と同じ） */
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettingsValues = {
  master_enabled: false,
  timezone: 'Asia/Tokyo',
  pre_shoot_enabled: true,
  pre_shoot_timings: ['before_60'],
  day_before_time: '20:00',
  during_enabled: true,
  during_timings: ['end_10'],
  gps_return_alert: false,
  return_buffer_minutes: 5,
  walking_speed_m_per_min: 80,
}

/** 保存前の入力を DB の制約に収める */
export function sanitizeSettings(input: NotificationSettingsValues): NotificationSettingsValues {
  const clamp = (n: number, min: number, max: number, fallback: number) =>
    Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback
  const preKeys = new Set<string>(PRE_SHOOT_TIMINGS.map((t) => t.key))
  const duringKeys = new Set<string>(DURING_TIMINGS.map((t) => t.key))
  return {
    ...input,
    timezone: input.timezone || DEFAULT_NOTIFICATION_SETTINGS.timezone,
    pre_shoot_timings: [...new Set(input.pre_shoot_timings)].filter((k) => preKeys.has(k)),
    day_before_time: /^([01]\d|2[0-3]):[0-5]\d$/.test(input.day_before_time)
      ? input.day_before_time
      : DEFAULT_NOTIFICATION_SETTINGS.day_before_time,
    during_timings: [...new Set(input.during_timings)].filter((k) => duringKeys.has(k)),
    return_buffer_minutes: clamp(input.return_buffer_minutes, 0, 120, 5),
    walking_speed_m_per_min: clamp(input.walking_speed_m_per_min, 10, 300, 80),
  }
}
