import { beforeEach, describe, expect, it } from 'vitest'

import { createShootHistory, updateShootHistory, type ShootHistoryInput } from '@/lib/actions/archives'
import { createReservation, updateReservation, type ReservationInput } from '@/lib/actions/reservations'
import { createWishlistModel, updateWishlistModel } from '@/lib/actions/wishlist'
import { db } from '@/lib/db'
import { createRow } from '@/lib/sync/mutations'

import { currentShootOfRecord, currentShootOfSession, findModelPrompts, findWishModelPrompt } from '../model-candidates'

const USER = '11111111-1111-4111-8111-111111111111'

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})

function reservation(overrides: Partial<ReservationInput> = {}): ReservationInput {
  return {
    eventName: '春の撮影会',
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

function history(overrides: Partial<ShootHistoryInput> = {}): ShootHistoryInput {
  return {
    eventName: '春の撮影会',
    shootCategory: 'solo',
    modelName: '葵',
    concept: '',
    placeCategory: 'studio',
    venueName: '',
    shootDate: '2026-04-01',
    storageUrls: [],
    ...overrides,
  }
}

const addModel = (name: string, affiliation: string) =>
  createRow('models', { user_id: USER, name, affiliation, sub_affiliations: [], sns_accounts: [], sns_links: {} })

const liveModels = async () => (await db.models.toArray()).filter((m) => !m.deleted_at)

describe('同名モデルの選択画面の対象', () => {
  it('同名がいなければ出さない', async () => {
    await addModel('葵', '春の撮影会')
    expect(await findModelPrompts({ modelName: '茜', eventName: '' })).toEqual([])
  })

  it('撮影会名が所属と一致しても、空でも、別の撮影会でも出す', async () => {
    const id = await addModel('葵', '春の撮影会')
    for (const eventName of ['春の撮影会', '', '秋の撮影会']) {
      const [prompt] = await findModelPrompts({ modelName: ' 葵 ', eventName })
      expect(prompt.candidates.map((c) => c.id)).toEqual([id])
      expect(prompt.candidates[0].matchesEvent).toBe(eventName === '春の撮影会')
    }
  })

  it('別名義でも見つけ、2人目以降も対象にする', async () => {
    const id = await addModel('栞奈', 'フリー')
    await createRow('model_former_names', { user_id: USER, model_id: id, name: '旧栞奈', name_kana: null })
    await addModel('葵', 'フリー')

    const prompts = await findModelPrompts({ modelName: '葵', extraModelNames: ['旧栞奈', '茜'], eventName: '' })

    expect(prompts.map((p) => p.inputName)).toEqual(['葵', '旧栞奈'])
    expect(prompts[1].candidates[0]).toMatchObject({ id, name: '栞奈', formerNames: ['旧栞奈'] })
  })

  it('アカウントと撮影日を返し、最近撮影したモデルを先に並べる', async () => {
    await createShootHistory(USER, history({ shootDate: '2026-04-01' }))
    await createShootHistory(USER, history({ shootDate: '2026-05-01', modelChoices: { 葵: 'new' } }))
    const unshot = await addModel('葵', 'フリー')
    await db.models.update(unshot, { sns_accounts: [{ service: 'x', value: '@aoi' }] })

    const [prompt] = await findModelPrompts({ modelName: '葵', eventName: '' }, undefined, { now: new Date('2026-11-01') })

    expect(prompt.candidates.map((c) => c.lastShoot?.date ?? null)).toEqual(['2026-05-01', '2026-04-01', null])
    expect(prompt.candidates[0]).toMatchObject({ shootCount: 1, lastShoot: { eventName: '春の撮影会' } })
    expect(prompt.candidates[2].accounts).toEqual([{ service: 'x', value: '@aoi' }])
  })

  it.each(['春の撮影会', ''])(
    '編集で撮影会名（%s）とモデル名を変えなければ出さず、今のモデルを保つ',
    async (eventName) => {
      const { sessionId } = await createReservation(USER, reservation({ eventName }))
      const [model] = await liveModels()
      // 同名の別人がいても、所属を手で変えていても、今のモデルのまま
      await addModel('葵', eventName || 'フリー')
      await db.models.update(model.id, { affiliation: '事務所' })

      const current = await currentShootOfSession(sessionId)
      expect(await findModelPrompts({ modelName: '葵', eventName }, current)).toEqual([])
      await updateReservation(sessionId, reservation({ eventName }))

      expect(await liveModels()).toHaveLength(2)
      expect((await currentShootOfSession(sessionId))?.links.map((l) => l.modelId)).toEqual([model.id])
      expect((await db.models.get(model.id))?.sub_affiliations).toEqual([])
    },
  )

  it('編集で撮影会名を変えたら出し、今のモデルを先頭にする', async () => {
    const other = await addModel('葵', '秋の撮影会')
    const { sessionId } = await createReservation(USER, reservation({ modelChoices: { 葵: 'new' } }))
    const current = await currentShootOfSession(sessionId)

    const [prompt] = await findModelPrompts({ modelName: '葵', eventName: '秋の撮影会' }, current)

    expect(prompt.candidates.map((c) => [c.id, c.isCurrent])).toEqual([
      [current!.links[0].modelId, true],
      [other, false],
    ])
  })

  it('同じ撮影会の同名でも、新規を選べば別のモデルになる', async () => {
    const first = await createReservation(USER, reservation())
    const second = await createReservation(USER, reservation({ modelChoices: { 葵: 'new' } }))

    expect(second.newModelId).not.toBeNull()
    expect(second.newModelId).not.toBe(first.newModelId)
  })

  it('選んだモデルが無くなっていたらエラー', async () => {
    await expect(createReservation(USER, reservation({ modelChoices: { 葵: 'missing' } }))).rejects.toThrow(
      '見つかりません',
    )
  })
})

describe('撮影が終わった記録の編集', () => {
  const ask = async (historyId: string, input = history()) =>
    findModelPrompts(input, await currentShootOfRecord('history', historyId), { askUnchanged: true })
  const linked = async () => (await db.shoot_history_models.toArray()).map((l) => l.model_id)

  it('何も変えなくても毎回聞き、今のモデルを示す。選び直しても所属は変えない', async () => {
    const { historyId } = await createShootHistory(USER, history())
    const [model] = await liveModels()
    await db.models.update(model.id, { affiliation: '事務所' })

    const [prompt] = await ask(historyId)
    expect(prompt.candidates).toMatchObject([{ id: model.id, isCurrent: true, addsAffiliation: false }])
    await updateShootHistory(USER, historyId, history({ modelChoices: { 葵: model.id } }))

    expect(await linked()).toEqual([model.id])
    expect((await db.models.get(model.id))?.sub_affiliations).toEqual([])
  })

  it('同名の別のモデルに付け替えられる。撮影会名が所属に無ければ追加する', async () => {
    const { historyId } = await createShootHistory(USER, history())
    const other = await addModel('葵', '秋の撮影会')

    const [prompt] = await ask(historyId)
    expect(prompt.candidates.find((c) => c.id === other)).toMatchObject({ isCurrent: false, addsAffiliation: true })
    await updateShootHistory(USER, historyId, history({ modelChoices: { 葵: other } }))

    expect(await linked()).toEqual([other])
    expect((await db.models.get(other))?.sub_affiliations).toEqual(['春の撮影会'])
  })

  it('新規を選ぶと、別のモデルに分けられる', async () => {
    const { historyId } = await createShootHistory(USER, history())
    const before = await linked()

    await updateShootHistory(USER, historyId, history({ modelChoices: { 葵: 'new' } }))

    expect(await liveModels()).toHaveLength(2)
    expect(await linked()).not.toEqual(before)
  })
})

describe('撮影希望の同名モデル', () => {
  const wish = { modelName: '葵', eventName: '秋の撮影会', costumeOptions: '', shootingMethodOptions: '' }

  it('選んだモデルを使い、所属は増やさない。新規も選べる', async () => {
    const id = await addModel('葵', '春の撮影会')
    expect((await findWishModelPrompt('葵'))?.candidates.map((c) => c.id)).toEqual([id])

    await createWishlistModel(USER, wish, id)
    expect((await db.models.get(id))?.sub_affiliations).toEqual([])

    await createWishlistModel(USER, wish, 'new')
    expect(await liveModels()).toHaveLength(2)
  })

  it('編集でモデル名を変えなければ出さず、同名がいても今のモデルを保つ', async () => {
    await addModel('葵', 'フリー')
    const current = await addModel('葵', '春の撮影会')
    const wishId = await createWishlistModel(USER, wish, current)

    expect(await findWishModelPrompt('葵', current)).toBeNull()
    await updateWishlistModel(USER, wishId, wish)

    expect((await db.wishlist_models.get(wishId))?.model_id).toBe(current)
  })
})
