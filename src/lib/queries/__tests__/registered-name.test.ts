import { beforeEach, describe, expect, it } from 'vitest'

import { createShootHistory, updateShootHistory, type ShootHistoryInput } from '@/lib/actions/archives'
import { updateModel, mergeModelInto, type ModelInput } from '@/lib/actions/models'
import { createReservation, updateReservation, type ReservationInput } from '@/lib/actions/reservations'
import { confirmShoot, updateConfirmedShoot, type ShootConfirmInput } from '@/lib/actions/shoots'
import { db } from '@/lib/db'
import { createRow } from '@/lib/sync/mutations'

import { EMPTY_SHOOT_SEARCH, filterShootArchive, loadShootArchive, loadShootRecord } from '../archives'
import { loadDashboard } from '../dashboard'
import { currentShootOfRecord, currentShootOfSession, findModelPrompts } from '../model-candidates'
import { loadReservationInput, loadReservationSchedule } from '../reservations'
import { loadConfirmableReservations, loadConfirmedShoots } from '../shoots'

const USER = '11111111-1111-4111-8111-111111111111'

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})

const reservation = (overrides: Partial<ReservationInput> = {}): ReservationInput => ({
  eventName: '春の撮影会',
  shootCategory: 'solo',
  modelName: '旧名',
  concept: '',
  venueName: '',
  shootDate: '2099-12-20',
  bookingOpensAt: '2099-11-20T20:00',
  bookingMethod: 'page',
  bookingContact: 'https://example.com',
  shootFee: '',
  costumeOptions: '',
  shootingMethodOptions: '',
  paymentTiming: null,
  paymentDate: '',
  ...overrides,
})

const confirmation = (overrides: Partial<ShootConfirmInput> = {}): ShootConfirmInput => ({
  fromSessionId: '',
  eventName: '春の撮影会',
  shootCategory: 'solo',
  modelName: '旧名',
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
})

const history = (overrides: Partial<ShootHistoryInput> = {}): ShootHistoryInput => ({
  eventName: '春の撮影会',
  shootCategory: 'solo',
  modelName: '旧名',
  concept: '',
  placeCategory: 'studio',
  venueName: '',
  shootDate: '2026-04-01',
  storageUrls: [],
  ...overrides,
})

const edit: ModelInput = {
  name: '現在名',
  nameKana: '',
  accounts: [],
  contactMethod: '',
  contactValue: '',
  affiliations: ['春の撮影会'],
  mainAffiliation: 0,
  aliases: [],
  isFavorite: false,
  status: 'active',
  notes: '',
}

/** 「現在名」で、別名義に「旧名」を持つモデル */
async function renamedModel() {
  const id = await createRow('models', {
    user_id: USER, name: '現在名', affiliation: '春の撮影会', sub_affiliations: [], sns_accounts: [], sns_links: {},
  })
  await createRow('model_former_names', { user_id: USER, model_id: id, name: '旧名', name_kana: null })
  return id
}

const onlyModel = async () => {
  const models = (await db.models.toArray()).filter((m) => !m.deleted_at)
  expect(models).toHaveLength(1)
  return models[0]
}

const snapshots = async () =>
  [...(await db.slot_models.toArray()), ...(await db.shoot_history_models.toArray())].map((l) => l.model_name)

describe('撮影時・登録時の名義', () => {
  it('3つの入力はどれも、マスタの今の名前ではなく入力した名前を残す', async () => {
    const id = await renamedModel()
    await createReservation(USER, reservation({ modelChoices: { 旧名: id } }))
    await confirmShoot(USER, confirmation({ modelChoices: { 旧名: id } }))
    await createShootHistory(USER, history({ modelChoices: { 旧名: id } }))

    expect((await onlyModel()).id).toBe(id)
    expect(await snapshots()).toEqual(['旧名', '旧名', '旧名'])
  })

  it('改名しても、予約・撮影の表示と編集フォームは当時の名義のまま', async () => {
    const { sessionId } = await createReservation(USER, reservation())
    const { slotId } = await confirmShoot(USER, confirmation({ modelChoices: { 旧名: (await onlyModel()).id } }))
    await updateModel((await onlyModel()).id, edit)

    expect((await loadReservationSchedule())[0].modelNames).toEqual(['旧名'])
    expect((await loadReservationInput(sessionId))?.modelName).toBe('旧名')
    expect((await loadConfirmableReservations())[0]).toMatchObject({ modelName: '旧名' })
    expect((await loadConfirmableReservations())[0].label).toContain('旧名')
    expect((await loadConfirmedShoots())[0].models[0].name).toBe('旧名')
    expect((await loadShootRecord('slot', slotId))?.modelNames).toEqual(['旧名'])
    const dashboard = await loadDashboard(new Date('2026-11-01'))
    expect(JSON.stringify(dashboard)).toContain('旧名')
    expect(JSON.stringify(dashboard)).not.toContain('現在名')
  })

  // 別名義に残さず改名した場合。当時の名義はマスタのどの名前にも当たらない
  it('別名義に無い当時名義のまま編集・確定しても、聞かずに同じモデルと名義を保つ', async () => {
    const { sessionId } = await createReservation(USER, reservation())
    const { historyId } = await createShootHistory(USER, history({ modelChoices: { 旧名: (await onlyModel()).id } }))
    const { slotId } = await confirmShoot(USER, confirmation({ modelChoices: { 旧名: (await onlyModel()).id } }))
    const { id } = await onlyModel()
    await updateModel(id, edit)

    const input = reservation()
    expect(await findModelPrompts(input, await currentShootOfSession(sessionId))).toEqual([])
    await updateReservation(sessionId, input)
    expect(await findModelPrompts(history(), await currentShootOfRecord('history', historyId))).toEqual([])
    await updateShootHistory(USER, historyId, history())
    await updateConfirmedShoot(USER, slotId, { ...confirmation(), storageUrls: [] })
    await confirmShoot(USER, confirmation({ fromSessionId: sessionId }))

    expect((await onlyModel()).id).toBe(id)
    expect(await snapshots()).toEqual(['旧名', '旧名', '旧名'])
  })

  it('撮影会名を変えた編集では、当時名義でも今のモデルを選択肢に出し、選べる', async () => {
    const { historyId } = await createShootHistory(USER, history())
    const { id } = await onlyModel()
    await updateModel(id, edit)

    const input = history({ eventName: '秋の撮影会' })
    const [prompt] = await findModelPrompts(input, await currentShootOfRecord('history', historyId))
    expect(prompt.candidates.map((c) => [c.id, c.isCurrent])).toEqual([[id, true]])
    await updateShootHistory(USER, historyId, { ...input, modelChoices: { 旧名: id } })

    expect((await onlyModel()).id).toBe(id)
    expect(await snapshots()).toEqual(['旧名'])
  })

  it('編集で名義を書き換えると、同じモデルのまま名義だけ直る', async () => {
    const id = await renamedModel()
    const { historyId } = await createShootHistory(USER, history({ modelChoices: { 旧名: id } }))
    const before = (await db.shoot_history_models.toArray())[0]

    await updateShootHistory(USER, historyId, history({ modelName: '現在名' }))

    expect(await db.shoot_history_models.toArray()).toMatchObject([
      { id: before.id, model_id: id, model_name: '現在名' },
    ])
  })

  it('撮影日時を過ぎた確定撮影は、終了前でも過去の撮影として扱う', async () => {
    const { slotId } = await confirmShoot(USER, confirmation({ startTime: '13:00', endTime: '15:00' }))

    // 撮影の最中
    const during = await loadShootArchive(new Date('2026-06-01T14:00:00'))
    expect(during).toMatchObject([{ id: slotId, past: true }])
    expect(await loadShootArchive(new Date('2026-06-01T12:00:00'))).toEqual([])
  })

  it('現在名・旧名（別名義）・当時名のどれでも検索できる', async () => {
    await createShootHistory(USER, history({ modelName: '当時名' }))
    const { id } = await onlyModel()
    await updateModel(id, { ...edit, aliases: [{ name: '旧名', kana: '' }] })

    const records = await loadShootArchive(new Date('2026-11-01'))
    for (const modelName of ['現在名', '旧名', '当時名']) {
      expect(filterShootArchive(records, { ...EMPTY_SHOOT_SEARCH, modelName })).toHaveLength(1)
    }
    expect(records[0].modelNames).toEqual(['当時名'])
  })

  it('名義を持たない古い明細は、モデルを統合しても統合前の名前を残す', async () => {
    const target = await renamedModel()
    const source = await createRow('models', {
      user_id: USER, name: '統合される名前', affiliation: 'フリー', sub_affiliations: [], sns_accounts: [], sns_links: {},
    })
    const link = await createRow('slot_models', { user_id: USER, slot_id: 's', model_id: source } as never)

    await mergeModelInto(target, source)

    expect(await db.slot_models.get(link)).toMatchObject({ model_id: target, model_name: '統合される名前' })
  })
})
