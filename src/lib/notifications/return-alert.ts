/**
 * GPS 連携の「戻り限界アラート」の判定と URL 生成。
 *
 * 撮影中に基準地点（撮影開始時の現在地。取れなければ集合場所）から離れても、
 * 終了時刻までに戻れるうちに知らせる。純粋な計算だけを持ち、位置情報の取得や通知は呼び出し側が行う。
 */

export interface LatLng {
  lat: number
  lng: number
}

/** 迂回係数。直線距離に掛けて、道なりの距離を概算する */
export const DETOUR_FACTOR = 1.3

/** これ未満の距離は、GPS の誤差とみなして通知しない（m） */
export const MIN_ALERT_DISTANCE_M = 50

/** 戻り限界アラートに必要な、会場（スタジオ・ロケ地）の情報 */
export interface ReturnAlertVenue {
  kind: 'studio' | 'location'
  requires_return_alert: boolean
}

/**
 * 戻り限界アラートを使うか。
 *   1. 全体の設定（gps_return_alert）が OFF なら常に無効
 *   2. 予約ごとの上書き（true / false）があればそれを優先
 *   3. 未設定（null）は自動判定:
 *      - スタジオ未指定（屋外ロケなど。ロケ地を含む） → 有効
 *      - 広い施設・屋外併設のフラグ付きスタジオ → 有効
 *      - 通常の屋内スタジオ → 無効
 */
export function isReturnAlertEnabled({
  settingEnabled,
  override,
  venue,
}: {
  settingEnabled: boolean
  override: boolean | null | undefined
  venue: ReturnAlertVenue | null | undefined
}): boolean {
  if (!settingEnabled) return false
  if (override === true || override === false) return override
  if (!venue || venue.kind !== 'studio') return true
  return venue.requires_return_alert
}

const EARTH_RADIUS_M = 6_371_000
const toRad = (deg: number) => (deg * Math.PI) / 180

/** 2点間の直線距離（m）。ハーバーサイン公式 */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** 推定の戻り時間（分）。直線距離 × 迂回係数 ÷ 徒歩ペース */
export function estimateReturnMinutes(
  distanceM: number,
  walkingSpeedMPerMin: number,
  detourFactor: number = DETOUR_FACTOR,
): number {
  if (walkingSpeedMPerMin <= 0) return Number.POSITIVE_INFINITY
  return (distanceM * detourFactor) / walkingSpeedMPerMin
}

/** 終了予定までの残り時間（分）。過ぎていれば負 */
export function remainingMinutes(endMs: number, nowMs: number): number {
  return (endMs - nowMs) / 60_000
}

export interface ReturnCheck {
  distanceM: number
  returnMinutes: number
  remainingMinutes: number
  /** 通知する（限界ラインに達した）か */
  shouldAlert: boolean
}

/**
 * 戻り限界ラインの判定。
 * 戻り時間 >= 残り時間 - 目標帰着バッファ になったら通知する。ただし極端に近い距離（GPS の誤差）は除く。
 * 撮影がもう終わっている（残り時間が 0 以下）ときは通知しない。
 */
export function checkReturnLimit({
  current,
  base,
  endMs,
  nowMs,
  bufferMinutes,
  walkingSpeedMPerMin,
}: {
  current: LatLng
  base: LatLng
  endMs: number
  nowMs: number
  bufferMinutes: number
  walkingSpeedMPerMin: number
}): ReturnCheck {
  const distanceM = distanceMeters(current, base)
  const returnMinutes = estimateReturnMinutes(distanceM, walkingSpeedMPerMin)
  const remaining = remainingMinutes(endMs, nowMs)
  return {
    distanceM,
    returnMinutes,
    remainingMinutes: remaining,
    shouldAlert:
      remaining > 0 && distanceM >= MIN_ALERT_DISTANCE_M && returnMinutes >= remaining - bufferMinutes,
  }
}

const coord = (p: LatLng) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`

/** Google マップで地点をピン表示する URL */
export function googleMapsPinUrl(point: LatLng): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coord(point))}`
}

/** Google マップの徒歩の経路案内 URL（現在地 → 基準地点） */
export function googleMapsDirectionsUrl(origin: LatLng, destination: LatLng): string {
  const params = new URLSearchParams({
    api: '1',
    origin: coord(origin),
    destination: coord(destination),
    travelmode: 'walking',
  })
  return `https://www.google.com/maps/dir/?${params.toString()}`
}
