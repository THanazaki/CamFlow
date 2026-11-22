import { slotEndMs } from '@/lib/slot-time'

import type { NotificationKind, NotificationSettingsValues } from './settings'

/**
 * 撮影前通知・撮影中通知の「いつ・何を送るか」の計算。
 *
 * サーバの定期実行（/api/push/dispatch）が、実行のたびに今の枠の時刻から計算し直す。
 * 通知の予約を持たず毎回計算するので、撮影枠の開始・終了時刻を後から変えても、
 * 古い時刻の通知が残ったり、新しい時刻の通知が漏れたりしない。
 * 同じ通知を二度送らないための記録（notification_deliveries）は、呼び出し側が持つ。
 */

export interface ScheduleSlot {
  id: string
  session_id: string
  start_at: string
  planned_minutes: number
  extended_minutes: number
  shoot_status: string
}

export interface ScheduleSession {
  title: string
  status: string
}

export interface DueNotification {
  slotId: string
  kind: NotificationKind
  /** 本来の送信時刻（ms） */
  fireAtMs: number
  title: string
  body: string
}

/** 実行の間隔が空いても取りこぼさないための猶予。これより古い送信時刻の通知は送らない */
export const DEFAULT_GRACE_MS = 15 * 60_000

const MIN = 60_000

const PRE_OFFSETS_MIN: Record<'before_60' | 'before_15' | 'before_5' | 'at_start', number> = {
  before_60: 60,
  before_15: 15,
  before_5: 5,
  at_start: 0,
}

const END_OFFSETS_MIN: Record<'end_15' | 'end_10' | 'end_5', number> = {
  end_15: 15,
  end_10: 10,
  end_5: 5,
}

interface Parts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

function partsInZone(ms: number, timeZone: string): Parts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
  const get: Record<string, number> = {}
  for (const p of fmt.formatToParts(new Date(ms))) {
    if (p.type !== 'literal') get[p.type] = Number(p.value)
  }
  return { year: get.year, month: get.month, day: get.day, hour: get.hour, minute: get.minute }
}

/** その時刻でのタイムゾーンの UTC からのずれ（ms） */
function zoneOffsetMs(ms: number, timeZone: string): number {
  const p = partsInZone(ms, timeZone)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / MIN) * MIN
}

/** タイムゾーンの壁時計（年月日・時分）を UTC の時刻（ms）にする */
export function zonedTimeToMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute)
  let ms = guess - zoneOffsetMs(guess, timeZone)
  // 夏時間の切り替えをまたぐ場合に備えて、ずれを取り直す
  ms = guess - zoneOffsetMs(ms, timeZone)
  return ms
}

/** タイムゾーンでの時刻表示（HH:MM） */
export function formatClock(ms: number, timeZone: string): string {
  const p = partsInZone(ms, timeZone)
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`
}

/** 前日の指定時刻（枠の開始日の前の日の HH:MM）の時刻（ms） */
export function dayBeforeMs(startMs: number, timeOfDay: string, timeZone: string): number {
  const p = partsInZone(startMs, timeZone)
  const [hour, minute] = timeOfDay.split(':').map(Number)
  // Date.UTC は日の繰り下がり（1日の前日が前月末）も正しく扱う
  const prev = new Date(Date.UTC(p.year, p.month - 1, p.day - 1))
  return zonedTimeToMs(prev.getUTCFullYear(), prev.getUTCMonth() + 1, prev.getUTCDate(), hour, minute, timeZone)
}

function messageFor(
  kind: NotificationKind,
  startMs: number,
  endMs: number,
  title: string,
  timeZone: string,
): { title: string; body: string } {
  const start = formatClock(startMs, timeZone)
  const end = formatClock(endMs, timeZone)
  switch (kind) {
    case 'day_before':
      return { title: '明日の撮影', body: `${title}（${start}〜${end}）` }
    case 'before_60':
      return { title: '撮影の1時間前', body: `${title}（${start}開始）` }
    case 'before_15':
      return { title: '撮影の15分前', body: `${title}（${start}開始）` }
    case 'before_5':
      return { title: '撮影の5分前', body: `${title}（${start}開始）` }
    case 'at_start':
      return { title: '撮影開始', body: `${title}（${start}〜${end}）` }
    case 'half':
      return { title: '撮影時間の半分が経過', body: `${title}（${end}終了）` }
    case 'end_15':
      return { title: '終了まであと15分', body: `${title}（${end}終了）` }
    case 'end_10':
      return { title: '終了まであと10分', body: `${title}（${end}終了）` }
    case 'end_5':
      return { title: '終了まであと5分', body: `${title}（${end}終了）` }
  }
}

/**
 * 今送るべき通知を返す。
 * 送信時刻が「今から猶予の間」に入っていて、まだ送っていないものだけ。
 * 撮影前の通知は開始前の送信時刻、撮影中の通知は開始〜終了の間の送信時刻だけが対象。
 */
export function computeDueNotifications({
  settings,
  slots,
  sessions,
  sent,
  nowMs,
  graceMs = DEFAULT_GRACE_MS,
}: {
  settings: NotificationSettingsValues
  slots: ScheduleSlot[]
  sessions: Map<string, ScheduleSession>
  /** 送信済みの `${slotId}:${kind}` */
  sent: Set<string>
  nowMs: number
  graceMs?: number
}): DueNotification[] {
  if (!settings.master_enabled) return []
  const due: DueNotification[] = []

  for (const slot of slots) {
    if (slot.shoot_status !== 'planned') continue
    const session = sessions.get(slot.session_id)
    if (!session || (session.status !== 'confirmed' && session.status !== 'done')) continue

    const startMs = new Date(slot.start_at).getTime()
    const endMs = slotEndMs(slot)
    if (!Number.isFinite(startMs) || endMs <= nowMs) continue

    const candidates: { kind: NotificationKind; fireAtMs: number }[] = []
    if (settings.pre_shoot_enabled) {
      for (const kind of settings.pre_shoot_timings) {
        const fireAtMs =
          kind === 'day_before'
            ? dayBeforeMs(startMs, settings.day_before_time, settings.timezone)
            : startMs - PRE_OFFSETS_MIN[kind] * MIN
        // 前日の指定時刻が開始より後（日をまたぐ設定ミスなど）なら送らない
        if (fireAtMs <= startMs) candidates.push({ kind, fireAtMs })
      }
    }
    if (settings.during_enabled) {
      for (const kind of settings.during_timings) {
        const fireAtMs = kind === 'half' ? startMs + (endMs - startMs) / 2 : endMs - END_OFFSETS_MIN[kind] * MIN
        // 撮影枠が短くて開始より前になるものは、撮影前通知と紛らわしいので送らない
        if (fireAtMs > startMs) candidates.push({ kind, fireAtMs })
      }
    }

    for (const { kind, fireAtMs } of candidates) {
      if (fireAtMs > nowMs || fireAtMs <= nowMs - graceMs) continue
      if (sent.has(`${slot.id}:${kind}`)) continue
      const message = messageFor(kind, startMs, endMs, session.title, settings.timezone)
      due.push({ slotId: slot.id, kind, fireAtMs, ...message })
    }
  }
  return due.sort((a, b) => a.fireAtMs - b.fireAtMs)
}
