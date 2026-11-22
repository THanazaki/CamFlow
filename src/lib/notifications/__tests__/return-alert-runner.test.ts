import { beforeEach, describe, expect, it } from 'vitest'

import { confirmShoot, type ShootConfirmInput } from '@/lib/actions/shoots'
import { db } from '@/lib/db'
import { createRow } from '@/lib/sync/mutations'

import { runReturnAlertCheck } from '../return-alert-runner'
import { DEFAULT_NOTIFICATION_SETTINGS } from '../settings'

const USER = '11111111-1111-4111-8111-111111111111'
const at = (hhmm: string) => new Date(`2026-06-10T${hhmm}:00`).getTime()
const BASE = { lat: 35.681236, lng: 139.767125 }
// 北へ約 1km（戻りに約16分）
const FAR = { lat: BASE.lat + 0.009, lng: BASE.lng }

function confirmation(overrides: Partial<ShootConfirmInput> = {}): ShootConfirmInput {
  return {
    fromSessionId: '',
    eventName: '',
    shootCategory: 'solo',
    modelName: '葵',
    concept: '',
    placeCategory: 'outdoor',
    venueName: '',
    meetingPoint: '',
    shootDate: '2026-06-10',
    meetingTime: '',
    startTime: '13:00',
    endTime: '14:00',
    paymentTiming: null,
    paymentDate: '',
    shootFee: '',
    costumeOptions: '',
    shootingMethodOptions: '',
    ...overrides,
  }
}

async function enableGps(overrides: Partial<typeof DEFAULT_NOTIFICATION_SETTINGS> = {}) {
  await createRow('notification_settings', {
    user_id: USER,
    ...DEFAULT_NOTIFICATION_SETTINGS,
    master_enabled: true,
    gps_return_alert: true,
    ...overrides,
  })
}

function run(nowMs: number, position: typeof BASE | null) {
  const shown: { title: string; body: string; url: string }[] = []
  return {
    shown,
    promise: runReturnAlertCheck({
      nowMs,
      getPosition: async () => position,
      notify: async (title, body, url) => {
        shown.push({ title, body, url })
        return true
      },
    }),
  }
}

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('戻り限界アラートの確認', () => {
  it('設定がオフなら何もしない', async () => {
    await confirmShoot(USER, confirmation())
    const r = run(at('13:50'), FAR)
    expect(await r.promise).toBe(0)
    await enableGps({ gps_return_alert: false })
    const r2 = run(at('13:50'), FAR)
    expect(await r2.promise).toBe(0)
  })

  it('開始時の現在地を基準にし、離れて戻りが間に合わなくなったら1回だけ通知する', async () => {
    await enableGps()
    const { slotId } = await confirmShoot(USER, confirmation())

    // 開始5分後: 基準地点を覚える（離れていないので通知なし）
    expect(await run(at('13:05'), BASE).promise).toBe(0)
    // 開始30分後、約1km 離れている。残り30分 ≫ 戻り16分 + バッファ5分 → まだ通知しない
    expect(await run(at('13:30'), FAR).promise).toBe(0)
    // 残り20分: 戻り約16分 ≥ 20 - 5 → 通知
    const r = run(at('13:40'), FAR)
    expect(await r.promise).toBe(1)
    expect(r.shown[0].title).toBe('戻り限界です')
    expect(r.shown[0].url).toContain('google.com/maps/dir')
    expect((await db.slots.get(slotId))?.return_alert_sent_at).toBeTruthy()

    // 同じ枠では連投しない
    expect(await run(at('13:45'), FAR).promise).toBe(0)
  })

  it('基準地点を取れていなければ、集合場所の座標を使う', async () => {
    await enableGps()
    const { sessionId } = await confirmShoot(USER, confirmation())
    await db.sessions.update(sessionId, { meeting_lat: BASE.lat, meeting_lng: BASE.lng })
    // 開始から30分たって初めて開いた（開始時の位置は無い）
    expect(await run(at('13:40'), FAR).promise).toBe(1)
  })

  it('基準地点がどちらも無ければ通知しない', async () => {
    await enableGps()
    await confirmShoot(USER, confirmation())
    expect(await run(at('13:40'), FAR).promise).toBe(0)
  })

  it('通常の屋内スタジオは自動でオフ、広い施設のスタジオと予約ごとの上書きは従う', async () => {
    await enableGps()
    const { sessionId } = await confirmShoot(USER, confirmation({ placeCategory: 'studio', venueName: 'スタジオA' }))
    const session = (await db.sessions.get(sessionId))!
    await db.sessions.update(sessionId, { meeting_lat: BASE.lat, meeting_lng: BASE.lng })
    expect(session.venue_id).toBeTruthy()

    expect(await run(at('13:40'), FAR).promise).toBe(0)

    await db.venues.update(session.venue_id!, { requires_return_alert: true })
    expect(await run(at('13:40'), FAR).promise).toBe(1)
  })

  it('予約ごとの上書き（オフ）が施設のフラグより優先される', async () => {
    await enableGps()
    const { sessionId } = await confirmShoot(USER, confirmation())
    await db.sessions.update(sessionId, { meeting_lat: BASE.lat, meeting_lng: BASE.lng, gps_return_alert_override: false })
    expect(await run(at('13:40'), FAR).promise).toBe(0)
  })

  it('位置情報を取れないときは通知しない', async () => {
    await enableGps()
    const { sessionId } = await confirmShoot(USER, confirmation())
    await db.sessions.update(sessionId, { meeting_lat: BASE.lat, meeting_lng: BASE.lng })
    expect(await run(at('13:40'), null).promise).toBe(0)
  })
})
