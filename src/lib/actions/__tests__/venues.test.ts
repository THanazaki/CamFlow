import { beforeEach, describe, expect, it } from 'vitest'

import { db } from '@/lib/db'
import { EMPTY_SHOOT_SEARCH, filterShootArchive, loadShootArchive } from '@/lib/queries/archives'
import { loadVenueDetail, loadVenueList } from '@/lib/queries/venues'
import { createRow, softDeleteRow } from '@/lib/sync/mutations'

import { createShootHistory, updateShootHistory, type ShootHistoryInput } from '../archives'
import { createReservation, type ReservationInput } from '../reservations'
import { confirmShoot, type ShootConfirmInput } from '../shoots'
import { parseHourlyRate, updateVenue, type VenueInput } from '../venues'

const USER = '11111111-1111-4111-8111-111111111111'
const NOW = new Date('2026-06-15T12:00:00')

function reservation(overrides: Partial<ReservationInput> = {}): ReservationInput {
  return {
    eventName: '',
    shootCategory: 'solo',
    modelName: '葵',
    concept: '',
    venueName: '',
    shootDate: '2026-12-20',
    bookingOpensAt: '2026-11-20T20:00',
    bookingMethod: 'page',
    bookingContact: 'https://example.com',
    shootFee: '',
    costumeOptions: '',
    shootingMethodOptions: '',
    paymentTiming: null,
    paymentDate: '',
    ...overrides,
  }
}

function confirmation(overrides: Partial<ShootConfirmInput> = {}): ShootConfirmInput {
  return {
    fromSessionId: '',
    eventName: '',
    shootCategory: 'solo',
    modelName: '葵',
    concept: '',
    placeCategory: 'studio',
    venueName: '',
    meetingPoint: '',
    shootDate: '2026-06-01',
    meetingTime: '',
    startTime: '13:00',
    endTime: '15:00',
    paymentTiming: null,
    paymentDate: '',
    shootFee: '',
    costumeOptions: '',
    shootingMethodOptions: '',
    ...overrides,
  }
}

function history(overrides: Partial<ShootHistoryInput> = {}): ShootHistoryInput {
  return {
    eventName: '',
    shootCategory: 'solo',
    modelName: '葵',
    concept: '',
    placeCategory: 'studio',
    venueName: '',
    shootDate: '2026-01-10',
    storageUrls: [],
    ...overrides,
  }
}

function venueInput(overrides: Partial<VenueInput> = {}): VenueInput {
  return {
    name: 'スタジオA',
    kind: 'studio',
    address: '',
    nearestStation: '',
    url: '',
    hourlyRate: '',
    notes: '',
    isFavorite: false,
    requiresReturnAlert: false,
    ...overrides,
  }
}

const venueNames = async () => (await loadVenueList()).map((v) => v.name)

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('撮影場所の自動登録', () => {
  it('確定撮影情報入力ではスタジオだけ登録する。ロケ地は登録せず、場所名だけ撮影に残す', async () => {
    await confirmShoot(USER, confirmation({ venueName: ' スタジオA ', placeCategory: 'studio' }))
    const { sessionId } = await confirmShoot(
      USER,
      confirmation({ venueName: '代々木公園', placeCategory: 'outdoor', shootDate: '2026-06-02' }),
    )

    const venues = await db.venues.toArray()
    expect(venues.map((v) => [v.name, v.kind])).toEqual([['スタジオA', 'studio']])
    const session = await db.sessions.get(sessionId)
    expect(session?.venue_id).toBeNull()
    expect(session?.venue_name).toBe('代々木公園')
  })

  it('ロケ地は過去撮影登録で登録する。マスタにあれば確定撮影情報入力でも紐づく', async () => {
    await createShootHistory(USER, history({ venueName: '代々木公園', placeCategory: 'outdoor' }))
    const [location] = await db.venues.toArray()
    expect(location.kind).toBe('location')

    const { sessionId } = await confirmShoot(
      USER,
      confirmation({ venueName: '代々木公園', placeCategory: 'outdoor', shootDate: '2026-06-02' }),
    )
    expect((await db.sessions.get(sessionId))?.venue_id).toBe(location.id)
    expect(await db.venues.count()).toBe(1)
  })

  it('過去撮影登録でも登録する。同じ名前（大文字小文字の違いを含む）は増やさない', async () => {
    await createShootHistory(USER, history({ venueName: 'Studio A' }))
    await createShootHistory(USER, history({ venueName: 'studio a', shootDate: '2026-01-11' }))

    expect(await venueNames()).toEqual(['Studio A'])
    const [history1, history2] = await db.shoot_history.toArray()
    expect(history1.venue_id).toBe(history2.venue_id)
  })

  it('予約情報入力では登録しない。場所が空なら登録しない', async () => {
    await createReservation(USER, reservation({ venueName: '予約だけの場所' }))
    await confirmShoot(USER, confirmation({ venueName: '' }))

    expect(await venueNames()).toEqual([])
  })

  it('論理削除した場所と同じ名前なら新しく登録する', async () => {
    const old = await createRow('venues', { user_id: USER, name: 'スタジオA', kind: 'studio', is_favorite: false })
    await softDeleteRow('venues', old)

    await confirmShoot(USER, confirmation({ venueName: 'スタジオA' }))

    expect((await loadVenueList()).map((v) => v.id)).not.toContain(old)
    expect(await venueNames()).toEqual(['スタジオA'])
  })
})

describe('ロケ地マスタ・スタジオマスタの一覧', () => {
  it('種別ごとに分けて出す', async () => {
    await createRow('venues', { user_id: USER, name: 'スタジオA', kind: 'studio', is_favorite: false })
    await createRow('venues', { user_id: USER, name: '代々木公園', kind: 'location', is_favorite: false })

    expect((await loadVenueList('location')).map((v) => v.name)).toEqual(['代々木公園'])
    expect((await loadVenueList('studio')).map((v) => v.name)).toEqual(['スタジオA'])
    expect(await venueNames()).toEqual(['スタジオA', '代々木公園'])
  })
})

describe('ロケ地・スタジオマスタの一覧', () => {
  it('名前の順に返し、論理削除は出さない', async () => {
    await createRow('venues', { user_id: USER, name: 'スタジオB', kind: 'studio', is_favorite: false })
    await createRow('venues', { user_id: USER, name: 'スタジオA', kind: 'studio', is_favorite: false })
    const deleted = await createRow('venues', { user_id: USER, name: '消した場所', kind: 'location', is_favorite: false })
    await softDeleteRow('venues', deleted)

    expect(await venueNames()).toEqual(['スタジオA', 'スタジオB'])
  })
})

describe('撮影場所の編集', () => {
  it('全項目を保存し、前後の空白を除く', async () => {
    await confirmShoot(USER, confirmation({ venueName: 'スタジオA' }))
    const [venue] = await db.venues.toArray()

    await updateVenue(
      venue.id,
      venueInput({
        name: ' スタジオA 本館 ',
        kind: 'location',
        address: ' 東京都渋谷区 ',
        nearestStation: ' 渋谷 ',
        url: ' https://example.com ',
        hourlyRate: ' 5,000 ',
        notes: ' 電源あり ',
        isFavorite: true,
      }),
    )

    expect(await loadVenueDetail(venue.id)).toMatchObject({
      name: 'スタジオA 本館',
      kind: 'location',
      address: '東京都渋谷区',
      nearestStation: '渋谷',
      url: 'https://example.com',
      hourlyRate: 5000,
      notes: '電源あり',
      isFavorite: true,
    })
  })

  it('名前を変えると、紐づく撮影の場所の表示も新しい名前になる', async () => {
    await confirmShoot(USER, confirmation({ venueName: 'スタジオA' }))
    const [venue] = await db.venues.toArray()

    await updateVenue(venue.id, venueInput({ name: 'スタジオA 本館' }))

    expect((await loadShootArchive(NOW)).map((r) => r.venueName)).toEqual(['スタジオA 本館'])
  })

  it('空にした項目は null に戻す', async () => {
    const id = await createRow('venues', {
      user_id: USER,
      name: 'スタジオA',
      kind: 'studio',
      is_favorite: false,
      address: '住所',
      hourly_rate: 3000,
      notes: 'メモ',
    })

    await updateVenue(id, venueInput())

    expect(await loadVenueDetail(id)).toMatchObject({ address: null, hourlyRate: null, notes: null })
  })

  it('名前が空、他の場所と同じ名前、料金が不正ならエラーにして変更しない', async () => {
    const id = await createRow('venues', { user_id: USER, name: 'スタジオA', kind: 'studio', is_favorite: false })
    await createRow('venues', { user_id: USER, name: 'スタジオB', kind: 'studio', is_favorite: false })

    await expect(updateVenue(id, venueInput({ name: ' ' }))).rejects.toThrow('撮影場所を入力してください')
    await expect(updateVenue(id, venueInput({ name: 'スタジオb' }))).rejects.toThrow('既に登録されています')
    await expect(updateVenue(id, venueInput({ hourlyRate: '-100' }))).rejects.toThrow('0以上の整数')
    expect((await db.venues.get(id))?.name).toBe('スタジオA')
  })

  it('料金は空なら null、カンマ区切りも受け付け、小数は受け付けない', () => {
    expect(parseHourlyRate('')).toBeNull()
    expect(parseHourlyRate('1,500')).toBe(1500)
    expect(() => parseHourlyRate('1.5')).toThrow()
    expect(() => parseHourlyRate('abc')).toThrow()
  })

  it('論理削除した場所はエラー', async () => {
    const id = await createRow('venues', { user_id: USER, name: 'スタジオA', kind: 'studio', is_favorite: false })
    await softDeleteRow('venues', id)

    await expect(updateVenue(id, venueInput())).rejects.toThrow('見つかりませんでした')
    expect(await loadVenueDetail(id)).toBeNull()
  })
})

describe('過去撮影の複数ロケ地', () => {
  const outdoor = (overrides: Partial<ShootHistoryInput> = {}) =>
    history({ placeCategory: 'outdoor', venueName: '代々木公園', ...overrides })
  const extraNames = async () =>
    (await loadShootArchive(NOW)).map((r) => r.extraVenueNames)

  it('屋外は2か所目以降も登録し、ロケ地マスタに入る。1か所目と同じ・空・重複は除く', async () => {
    await createShootHistory(
      USER,
      outdoor({ extraVenueNames: ['新宿御苑', ' ', '代々木公園', 'Shinjuku Gyoen', 'shinjuku gyoen'] }),
    )

    // 同じ時刻に作った行の順は決まらないので、並びは問わない
    expect((await extraNames())[0].sort()).toEqual(['Shinjuku Gyoen', '新宿御苑'])
    expect(await extraNames()).toHaveLength(1)
    const venues = await db.venues.toArray()
    expect(venues.map((v) => [v.name, v.kind]).sort()).toEqual([
      ['Shinjuku Gyoen', 'location'],
      ['代々木公園', 'location'],
      ['新宿御苑', 'location'],
    ])
    expect((await loadVenueList('location')).length).toBe(3)
  })

  it('スタジオでは追加ロケ地を持たない。1か所目が空でも持たない', async () => {
    await createShootHistory(USER, history({ venueName: 'スタジオA', extraVenueNames: ['新宿御苑'] }))
    await createShootHistory(USER, outdoor({ venueName: '', extraVenueNames: ['新宿御苑'] }))

    expect(await extraNames()).toEqual([[], []])
    expect(await db.shoot_history_venues.count()).toBe(0)
  })

  it('編集で増減できる。場所区分をスタジオに変えると追加ロケ地は外れる', async () => {
    const { historyId } = await createShootHistory(USER, outdoor({ extraVenueNames: ['新宿御苑', '井の頭公園'] }))

    await updateShootHistory(USER, historyId, outdoor({ extraVenueNames: ['井の頭公園', '上野公園'] }))
    expect((await extraNames())[0].sort()).toEqual(['上野公園', '井の頭公園'].sort())
    expect(await db.shoot_history_venues.count()).toBe(2)

    await updateShootHistory(USER, historyId, history({ venueName: 'スタジオA', extraVenueNames: ['上野公園'] }))
    expect(await extraNames()).toEqual([[]])
    expect(await db.shoot_history_venues.count()).toBe(0)
  })

  it('撮影場所の検索は追加ロケ地にも当たり、マスタで名前を変えると表示も変わる', async () => {
    await createShootHistory(USER, outdoor({ extraVenueNames: ['新宿御苑'] }))

    const records = await loadShootArchive(NOW)
    expect(filterShootArchive(records, { ...EMPTY_SHOOT_SEARCH, venueName: '御苑' })).toHaveLength(1)
    expect(filterShootArchive(records, { ...EMPTY_SHOOT_SEARCH, venueName: '代々木' })).toHaveLength(1)

    const extra = (await db.venues.toArray()).find((v) => v.name === '新宿御苑')!
    await updateVenue(extra.id, venueInput({ name: '新宿御苑（改）', kind: 'location' }))
    expect(await extraNames()).toEqual([['新宿御苑（改）']])
  })
})

describe('戻り限界アラートのフラグ', () => {
  it('スタジオだけが持てる。ロケ地にすると外れる', async () => {
    const id = await createRow('venues', { user_id: USER, name: '広場', kind: 'studio', is_favorite: false, requires_return_alert: false })
    await updateVenue(id, venueInput({ name: '広場', requiresReturnAlert: true }))
    expect((await db.venues.get(id))?.requires_return_alert).toBe(true)
    await updateVenue(id, venueInput({ name: '広場', kind: 'location', requiresReturnAlert: true }))
    expect((await db.venues.get(id))?.requires_return_alert).toBe(false)
  })
})
