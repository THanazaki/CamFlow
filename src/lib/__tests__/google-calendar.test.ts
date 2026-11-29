import { describe, expect, it } from 'vitest'

import { CALENDAR_MEMO_LIMIT, googleCalendarUrl, type CalendarShoot } from '@/lib/google-calendar'

const SHOOT: CalendarShoot = {
  eventName: '秋の撮影会',
  shootCategory: 'group',
  modelName: '山田花子',
  extraModelNames: ['佐藤葵'],
  concept: 'ナチュラル',
  placeCategory: 'outdoor',
  venueName: '代々木公園',
  meetingPoint: '原宿駅',
  shootDate: '2026-12-05',
  meetingTime: '09:45',
  startTime: '10:00',
  endTime: '11:30',
  costumeOptions: '私服',
  shootingMethodOptions: '',
  memo: '雨天中止',
}

const params = (shoot: Partial<CalendarShoot> = {}) =>
  new URL(googleCalendarUrl({ ...SHOOT, ...shoot })).searchParams

/** ローカル時刻を、Google カレンダーの UTC の形にする */
const utc = (local: string) => new Date(local).toISOString().replace(/[-:]|\.\d{3}/g, '')

describe('Google カレンダーの登録画面の URL', () => {
  it('タイトル・開始と終了・場所を入れる', () => {
    const p = params()
    expect(p.get('action')).toBe('TEMPLATE')
    expect(p.get('text')).toBe('秋の撮影会 / 山田花子、佐藤葵')
    expect(p.get('dates')).toBe(`${utc('2026-12-05T10:00:00')}/${utc('2026-12-05T11:30:00')}`)
    expect(p.get('dates')).toMatch(/^\d{8}T\d{6}Z\/\d{8}T\d{6}Z$/)
    expect(p.get('location')).toBe('代々木公園')
  })

  it('説明には入力した項目だけを入れる', () => {
    expect(params().get('details')).toBe(
      [
        '撮影区分: 団体',
        'モデル: 山田花子、佐藤葵',
        'コンセプト: ナチュラル',
        '集合時刻: 09:45',
        '集合場所: 原宿駅',
        '衣装系オプション: 私服',
        'メモ: 雨天中止',
      ].join('\n'),
    )
  })

  it('撮影会名が無ければコンセプト、どちらも無ければモデル名をタイトルにする', () => {
    expect(params({ eventName: '' }).get('text')).toBe('ナチュラル / 山田花子、佐藤葵')
    expect(params({ eventName: '', concept: '', extraModelNames: [] }).get('text')).toBe(
      '山田花子 撮影',
    )
  })

  it('モデルを指定しない区分とスタジオでは、残っている入力を使わない', () => {
    const p = params({
      eventName: '',
      concept: '',
      shootCategory: 'large',
      placeCategory: 'studio',
      venueName: '',
    })
    expect(p.get('text')).toBe('大撮')
    expect(p.get('details')).not.toContain('山田花子')
    expect(p.get('details')).not.toContain('原宿駅')
    expect(p.has('location')).toBe(false)
  })

  it('場所が無い屋外の撮影は、集合場所を場所にする', () => {
    expect(params({ venueName: ' ' }).get('location')).toBe('原宿駅')
  })

  it('長いメモは切る', () => {
    const details = params({ memo: 'あ'.repeat(CALENDAR_MEMO_LIMIT + 1) }).get('details')!
    expect(details.endsWith(`メモ: ${'あ'.repeat(CALENDAR_MEMO_LIMIT)}…`)).toBe(true)
  })
})
