import { categoryHasMeetingPoint, type PlaceCategory } from '@/lib/place-category'
import {
  categoryHasModel,
  collectModelNames,
  fallbackShootTitle,
  shootCategoryLabel,
  type ShootCategory,
} from '@/lib/shoot-category'

/**
 * Google カレンダー連動。予定の内容を入力済みにした登録画面の URL を作る。
 * API は使わないので、Google の画面で「保存」するまで予定は作られず、その後の変更や中止も反映されない。
 */

/** 確定撮影情報入力のうち、予定に使う項目 */
export interface CalendarShoot {
  eventName: string
  shootCategory: ShootCategory
  modelName: string
  extraModelNames?: string[]
  concept: string
  placeCategory: PlaceCategory
  venueName: string
  meetingPoint: string
  /** YYYY-MM-DD */
  shootDate: string
  /** HH:mm。以下の時刻はすべて端末のローカル時刻 */
  meetingTime: string
  startTime: string
  endTime: string
  costumeOptions: string
  shootingMethodOptions: string
  memo?: string
}

/** 長いメモで URL が長くなりすぎると開けないので、この文字数で切る */
export const CALENDAR_MEMO_LIMIT = 500

/** Google カレンダーの日時の形（UTC の YYYYMMDDTHHMMSSZ） */
function toCalendarTime(date: string, time: string): string {
  return new Date(`${date}T${time}:00`).toISOString().replace(/[-:]|\.\d{3}/g, '')
}

/**
 * 予定の登録画面の URL。予定の時間は開始時刻から終了時刻まで。
 * 撮影料と支払方法は入れない（カレンダーは他の人と共有していることがあるため）。
 */
export function googleCalendarUrl(shoot: CalendarShoot): string {
  // 画面で隠れる欄は、入力が残っていても使わない（保存する内容と同じにする）
  const models = categoryHasModel(shoot.shootCategory)
    ? collectModelNames(shoot.modelName, shoot.extraModelNames).join('、')
    : ''
  const meetingPoint = categoryHasMeetingPoint(shoot.placeCategory) ? shoot.meetingPoint.trim() : ''

  const name = shoot.eventName.trim() || shoot.concept.trim()
  const title = name
    ? [name, models].filter(Boolean).join(' / ')
    : fallbackShootTitle(shoot.shootCategory, models)

  const memo = Array.from(shoot.memo?.trim() ?? '')
  const details = [
    ['撮影区分', shootCategoryLabel(shoot.shootCategory)],
    ['モデル', models],
    ['コンセプト', shoot.concept.trim()],
    ['集合時刻', shoot.meetingTime],
    ['集合場所', meetingPoint],
    ['衣装系オプション', shoot.costumeOptions.trim()],
    ['撮影方法オプション', shoot.shootingMethodOptions.trim()],
    [
      'メモ',
      memo.length > CALENDAR_MEMO_LIMIT
        ? `${memo.slice(0, CALENDAR_MEMO_LIMIT).join('')}…`
        : memo.join(''),
    ],
  ]
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`)
    .join('\n')

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${toCalendarTime(shoot.shootDate, shoot.startTime)}/${toCalendarTime(shoot.shootDate, shoot.endTime)}`,
    details,
  })
  const location = shoot.venueName.trim() || meetingPoint
  if (location) params.set('location', location)
  return `https://calendar.google.com/calendar/render?${params.toString()}`
}
