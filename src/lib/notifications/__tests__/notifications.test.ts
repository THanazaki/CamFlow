import { describe, expect, it } from 'vitest'

import {
  checkReturnLimit,
  distanceMeters,
  estimateReturnMinutes,
  googleMapsDirectionsUrl,
  googleMapsPinUrl,
  isReturnAlertEnabled,
} from '../return-alert'
import { computeDueNotifications, dayBeforeMs, formatClock, type ScheduleSlot } from '../schedule'
import { DEFAULT_NOTIFICATION_SETTINGS, sanitizeSettings, type NotificationSettingsValues } from '../settings'

const studio = { kind: 'studio' as const, requires_return_alert: false }
const bigStudio = { kind: 'studio' as const, requires_return_alert: true }
const location = { kind: 'location' as const, requires_return_alert: false }

describe('isReturnAlertEnabled', () => {
  it('全体の設定が OFF なら、上書きがあっても無効', () => {
    expect(isReturnAlertEnabled({ settingEnabled: false, override: true, venue: null })).toBe(false)
  })
  it('予約ごとの上書きが最優先', () => {
    expect(isReturnAlertEnabled({ settingEnabled: true, override: true, venue: studio })).toBe(true)
    expect(isReturnAlertEnabled({ settingEnabled: true, override: false, venue: null })).toBe(false)
    expect(isReturnAlertEnabled({ settingEnabled: true, override: false, venue: bigStudio })).toBe(false)
  })
  it('未設定は自動判定: スタジオ未指定・ロケ地は ON、施設フラグ付きスタジオは ON、通常のスタジオは OFF', () => {
    const auto = (venue: Parameters<typeof isReturnAlertEnabled>[0]['venue']) =>
      isReturnAlertEnabled({ settingEnabled: true, override: null, venue })
    expect(auto(null)).toBe(true)
    expect(auto(location)).toBe(true)
    expect(auto(bigStudio)).toBe(true)
    expect(auto(studio)).toBe(false)
  })
})

describe('戻り限界の判定', () => {
  const base = { lat: 35.681236, lng: 139.767125 }
  // 北へ約 1km
  const far = { lat: base.lat + 0.009, lng: base.lng }

  it('2点間の距離（直線）', () => {
    expect(distanceMeters(base, base)).toBe(0)
    expect(distanceMeters(base, far)).toBeGreaterThan(990)
    expect(distanceMeters(base, far)).toBeLessThan(1010)
  })

  it('戻り時間は 直線距離 × 迂回係数 ÷ 徒歩ペース', () => {
    expect(estimateReturnMinutes(800, 80, 1.5)).toBe(15)
    expect(estimateReturnMinutes(100, 0)).toBe(Number.POSITIVE_INFINITY)
  })

  const NOW = Date.UTC(2026, 5, 1, 3, 0)
  const check = (remainingMin: number, current = far, buffer = 5) =>
    checkReturnLimit({
      current,
      base,
      endMs: NOW + remainingMin * 60_000,
      nowMs: NOW,
      bufferMinutes: buffer,
      walkingSpeedMPerMin: 80,
    })

  it('戻り時間が 残り時間 - バッファ に達したら通知する', () => {
    // 約1km × 1.3 ÷ 80 ≒ 16.3分
    expect(check(40).shouldAlert).toBe(false)
    expect(check(21).shouldAlert).toBe(true)
    expect(check(22).shouldAlert).toBe(false)
  })
  it('バッファを大きくすると早く通知する', () => {
    expect(check(30, far, 15).shouldAlert).toBe(true)
  })
  it('基準地点のすぐ近く（GPS の誤差）と、終了後は通知しない', () => {
    expect(check(1, { lat: base.lat + 0.0002, lng: base.lng }).shouldAlert).toBe(false)
    expect(check(0).shouldAlert).toBe(false)
    expect(check(-5).shouldAlert).toBe(false)
  })
})

describe('Google マップの URL', () => {
  it('ピン表示と、現在地から基準地点への徒歩の経路案内', () => {
    expect(googleMapsPinUrl({ lat: 35.5, lng: 139.25 })).toBe(
      'https://www.google.com/maps/search/?api=1&query=35.500000%2C139.250000',
    )
    const url = new URL(googleMapsDirectionsUrl({ lat: 1, lng: 2 }, { lat: 3, lng: 4 }))
    expect(url.searchParams.get('origin')).toBe('1.000000,2.000000')
    expect(url.searchParams.get('destination')).toBe('3.000000,4.000000')
    expect(url.searchParams.get('travelmode')).toBe('walking')
  })
})

describe('撮影前・撮影中の通知の計算', () => {
  // 2026-06-10 13:00〜14:00（日本時間）= 04:00〜05:00 UTC
  const START = Date.UTC(2026, 5, 10, 4, 0)
  const slot = (overrides: Partial<ScheduleSlot> = {}): ScheduleSlot => ({
    id: 'slot1',
    session_id: 's1',
    start_at: new Date(START).toISOString(),
    planned_minutes: 60,
    extended_minutes: 0,
    shoot_status: 'planned',
    ...overrides,
  })
  const sessions = new Map([['s1', { title: '春の撮影会', status: 'confirmed' }]])
  const settings = (o: Partial<NotificationSettingsValues> = {}): NotificationSettingsValues => ({
    ...DEFAULT_NOTIFICATION_SETTINGS,
    master_enabled: true,
    ...o,
  })
  const kindsAt = (s: NotificationSettingsValues, nowMs: number, sent: string[] = [], slots = [slot()]) =>
    computeDueNotifications({ settings: s, slots, sessions, sent: new Set(sent), nowMs }).map((d) => d.kind)

  it('マスタースイッチが OFF なら何も送らない', () => {
    expect(kindsAt(settings({ master_enabled: false }), START - 60 * 60_000)).toEqual([])
  })

  it('開始60分前の通知。送信時刻を過ぎて猶予の間なら送り、送信済みは送らない', () => {
    const s = settings({ pre_shoot_timings: ['before_60'] })
    expect(kindsAt(s, START - 61 * 60_000)).toEqual([])
    expect(kindsAt(s, START - 58 * 60_000)).toEqual(['before_60'])
    expect(kindsAt(s, START - 58 * 60_000, ['slot1:before_60'])).toEqual([])
    // 猶予（15分）を過ぎたら取りこぼし扱いで送らない
    expect(kindsAt(s, START - 40 * 60_000)).toEqual([])
  })

  it('撮影前通知をオフにすると送らない', () => {
    expect(kindsAt(settings({ pre_shoot_enabled: false, pre_shoot_timings: ['before_60'] }), START - 58 * 60_000)).toEqual([])
  })

  it('前日の指定時刻（タイムゾーンで計算）。月の初日の前日は前月末', () => {
    // 日本時間 2026-06-09 20:00 = 11:00 UTC
    expect(dayBeforeMs(START, '20:00', 'Asia/Tokyo')).toBe(Date.UTC(2026, 5, 9, 11, 0))
    const firstDay = Date.UTC(2026, 5, 1, 4, 0) // 6/1 13:00 JST
    expect(dayBeforeMs(firstDay, '20:00', 'Asia/Tokyo')).toBe(Date.UTC(2026, 4, 31, 11, 0))
    const s = settings({ pre_shoot_timings: ['day_before'] })
    expect(kindsAt(s, Date.UTC(2026, 5, 9, 11, 5))).toEqual(['day_before'])
  })

  it('撮影中: 終了N分前と、撮影時間の半分が経過', () => {
    const s = settings({ pre_shoot_enabled: false, during_timings: ['end_15', 'end_10', 'end_5', 'half'] })
    expect(kindsAt(s, START + 30 * 60_000 + 60_000)).toEqual(['half'])
    expect(kindsAt(s, START + 45 * 60_000 + 60_000)).toEqual(['end_15'])
    // 先に送るべきだった通知は送信済みとして数える（取りこぼしは猶予の間なら後から送る）
    expect(kindsAt(s, START + 50 * 60_000 + 60_000, ['slot1:half', 'slot1:end_15'])).toEqual(['end_10'])
    expect(kindsAt(s, START + 55 * 60_000 + 60_000, ['slot1:half', 'slot1:end_15', 'slot1:end_10'])).toEqual(['end_5'])
  })

  it('撮影枠の時間を延長・変更しても、今の終了時刻で計算し直す', () => {
    const s = settings({ pre_shoot_enabled: false, during_timings: ['end_10'] })
    const extended = [slot({ extended_minutes: 30 })] // 終了が 14:30 に
    expect(kindsAt(s, START + 50 * 60_000 + 60_000, [], extended)).toEqual([])
    expect(kindsAt(s, START + 80 * 60_000 + 60_000, [], extended)).toEqual(['end_10'])
  })

  it('半分経過は枠の長さに応じる（90分なら45分後）', () => {
    const s = settings({ pre_shoot_enabled: false, during_timings: ['half'] })
    const long = [slot({ planned_minutes: 90 })]
    expect(kindsAt(s, START + 44 * 60_000, [], long)).toEqual([])
    expect(kindsAt(s, START + 46 * 60_000, [], long)).toEqual(['half'])
  })

  it('開始より前になってしまう通知（短い枠の終了15分前）は送らない', () => {
    const s = settings({ pre_shoot_enabled: false, during_timings: ['end_15'] })
    expect(kindsAt(s, START - 5 * 60_000, [], [slot({ planned_minutes: 10 })])).toEqual([])
  })

  it('撮影済み・中止の枠、確定していない予約、終了後は送らない', () => {
    const s = settings({ pre_shoot_timings: ['at_start'] })
    expect(kindsAt(s, START + 60_000, [], [slot({ shoot_status: 'cancelled' })])).toEqual([])
    expect(kindsAt(s, START + 60_000, [], [slot({ shoot_status: 'shot' })])).toEqual([])
    expect(
      computeDueNotifications({
        settings: s,
        slots: [slot()],
        sessions: new Map([['s1', { title: 'x', status: 'planned' }]]),
        sent: new Set(),
        nowMs: START + 60_000,
      }),
    ).toEqual([])
    expect(kindsAt(s, START + 61 * 60_000)).toEqual([])
  })

  it('通知の文面に撮影会名と日本時間の時刻が入る', () => {
    const [d] = computeDueNotifications({
      settings: settings({ pre_shoot_timings: ['before_15'] }),
      slots: [slot()],
      sessions,
      sent: new Set(),
      nowMs: START - 14 * 60_000,
    })
    expect(d.title).toBe('撮影の15分前')
    expect(d.body).toBe('春の撮影会（13:00開始）')
    expect(formatClock(START, 'Asia/Tokyo')).toBe('13:00')
  })
})

describe('sanitizeSettings', () => {
  it('範囲外の数値と不明なタイミングを制約に収める', () => {
    const s = sanitizeSettings({
      ...DEFAULT_NOTIFICATION_SETTINGS,
      return_buffer_minutes: 999,
      walking_speed_m_per_min: 1,
      day_before_time: '25:00',
      pre_shoot_timings: ['before_5', 'before_5', 'nope' as never],
    })
    expect(s.return_buffer_minutes).toBe(120)
    expect(s.walking_speed_m_per_min).toBe(10)
    expect(s.day_before_time).toBe('20:00')
    expect(s.pre_shoot_timings).toEqual(['before_5'])
  })
})
