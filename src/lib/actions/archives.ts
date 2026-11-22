import { db } from '@/lib/db'
import { collectExtraVenueNames } from '@/lib/place-category'
import { categoryHasModel, collectModelNames, fallbackShootTitle } from '@/lib/shoot-category'
import { normalizeStorageUrls } from '@/lib/storage-urls'
import { createRow, deleteRow, softDeleteRow, updateRow } from '@/lib/sync/mutations'

import {
  reconcileModelLinks,
  freeModelKey,
  resolveVenue,
  resolveShootEvent,
  resolveShootModel,
  type EventOrganizerRow,
  type ShootDetailsInput,
} from './shoots'
import { registeredModelName } from './model-link'

/**
 * 過去撮影登録の書き込み。
 *
 * 運用フローを通していない過去の撮影を shoot_history + shoot_history_models として作る。
 * 登録した時点で撮影済みの実績として数えられる。
 */

export interface ShootHistoryInput extends Omit<ShootDetailsInput, 'meetingPoint'> {
  /** 保存先ストレージURL。空欄は無視する */
  storageUrls: string[]
}

/** ローカルタイムゾーンの今日（YYYY-MM-DD） */
export function localToday(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/**
 * 登録と編集で共通の処理。入力を検証してカラムに変換し、モデルと撮影会をマスタと突き合わせる。
 * current は更新する既存の行。
 */
async function prepareShootHistory(
  userId: string,
  input: ShootHistoryInput,
  current?: EventOrganizerRow,
  currentModelIds: string[] = [],
) {
  const hasModel = categoryHasModel(input.shootCategory)
  // 欄を隠す前の入力が残っていても、モデルを指定しない区分では使わない
  const modelNames = hasModel ? collectModelNames(input.modelName, input.extraModelNames) : []
  const modelName = modelNames[0] ?? ''
  const venueName = input.venueName.trim()
  const concept = input.concept.trim()
  const eventName = input.eventName.trim()
  const storageUrls = normalizeStorageUrls(input.storageUrls)

  if (hasModel && !modelName) {
    throw new Error('モデル名を入力してください')
  }
  // 登録すると撮影済みの実績に数えるので、未来の日付は受け付けない
  if (input.shootDate > localToday()) {
    throw new Error('撮影日には今日以前の日付を入力してください')
  }

  const event = await resolveShootEvent(userId, eventName, current)
  const model = hasModel
    ? await resolveShootModel(
        userId,
        modelName,
        event,
        currentModelIds,
        { addAffiliation: input.addAffiliation, freeModel: input.freeModel },
      )
    : null
  const extraIds: string[] = []
  for (const name of modelNames.slice(1)) {
    const extra = await resolveShootModel(userId, name, event, currentModelIds, {
      freeModel: input.extraFreeModels?.[freeModelKey(name)],
    })
    if (extra.id !== model?.id && !extraIds.includes(extra.id)) extraIds.push(extra.id)
  }
  const venueId = await resolveVenue(userId, venueName, input.placeCategory, { registerLocation: true })
  // 2か所目以降のロケ地（屋外だけ）。1か所目が空なら追加分も持たない
  const extraVenueIds: string[] = []
  const extraVenueNames = venueName
    ? collectExtraVenueNames(input.placeCategory, venueName, input.extraVenueNames)
    : []
  for (const name of extraVenueNames) {
    const id = await resolveVenue(userId, name, input.placeCategory, { registerLocation: true })
    if (id && id !== venueId && !extraVenueIds.includes(id)) extraVenueIds.push(id)
  }

  return {
    extraVenueIds,
    modelIds: model ? [model.id, ...extraIds] : [],
    newModelId: model?.created ? model.id : null,
    values: {
      shoot_date: input.shootDate,
      title: eventName || concept || fallbackShootTitle(input.shootCategory, modelName),
      organizer_id: event.organizerId,
      shoot_category: input.shootCategory,
      concept: concept || null,
      place_category: input.placeCategory,
      venue_id: venueId,
      venue_name: venueName || null,
      storage_urls: storageUrls,
      memo: input.memo?.trim() || null,
    },
  }
}

export async function createShootHistory(
  userId: string,
  input: ShootHistoryInput,
): Promise<{ historyId: string; newModelId: string | null }> {
  const { modelIds, newModelId, values, extraVenueIds } = await prepareShootHistory(userId, input)

  const historyId = await createRow('shoot_history', {
    user_id: userId,
    ...values,
    // NOT NULL + 既定値のカラムは、ローカル行とサーバ行の形をそろえるため明示する
    shoot_type: 'solo',
    venue_cost: 0,
    transport_cost: 0,
    entry_cost: 0,
    other_cost: 0,
    delivery_status: 'not_started',
  })

  // outbox は順に送信されるので、親 → 子の順に作れば FK の順序は保たれる
  for (const modelId of modelIds) {
    await addHistoryModel(userId, historyId, modelId)
  }
  for (const venueId of extraVenueIds) {
    await addHistoryVenue(userId, historyId, venueId)
  }

  return { historyId, newModelId }
}

/** 過去撮影の編集。撮影情報検索の編集画面から呼ぶ */
export async function updateShootHistory(
  userId: string,
  historyId: string,
  input: ShootHistoryInput,
): Promise<void> {
  const history = await db.shoot_history.get(historyId)
  if (!history) {
    throw new Error('撮影が見つかりませんでした')
  }
  const links = await db.shoot_history_models.where('shoot_history_id').equals(historyId).toArray()
  const { modelIds, values, extraVenueIds } = await prepareShootHistory(
    userId,
    input,
    history,
    links.map((l) => l.model_id),
  )

  await updateRow('shoot_history', historyId, values)

  await reconcileModelLinks(links, modelIds, {
    replace: async (linkId, modelId) =>
      updateRow('shoot_history_models', linkId, {
        model_id: modelId,
        model_name: await registeredModelName(modelId),
      }),
    remove: (linkId) => deleteRow('shoot_history_models', linkId),
    add: (modelId) => addHistoryModel(userId, historyId, modelId),
  })

  // 追加ロケ地は、無くなったものを消し、増えたものを足す
  const venueLinks = await db.shoot_history_venues.where('shoot_history_id').equals(historyId).toArray()
  for (const link of venueLinks) {
    if (!extraVenueIds.includes(link.venue_id)) await deleteRow('shoot_history_venues', link.id)
  }
  for (const venueId of extraVenueIds) {
    if (!venueLinks.some((l) => l.venue_id === venueId)) await addHistoryVenue(userId, historyId, venueId)
  }
}

async function addHistoryVenue(userId: string, historyId: string, venueId: string): Promise<void> {
  await createRow('shoot_history_venues', {
    user_id: userId,
    shoot_history_id: historyId,
    venue_id: venueId,
  })
}

async function addHistoryModel(userId: string, historyId: string, modelId: string): Promise<void> {
  await createRow('shoot_history_models', {
    user_id: userId,
    shoot_history_id: historyId,
    model_id: modelId,
    model_name: await registeredModelName(modelId),
    fee: 0,
    payment_status: 'paid',
  })
}

/**
 * 撮影記録の削除。撮影情報検索の詳細画面から呼ぶ。論理削除なので一覧・検索・統計から外れるだけで、行は残る。
 * 確定撮影情報入力で登録した撮影（slot）は枠を消し、同じ撮影イベントに生きた枠が残らなければイベントも消す。
 * モデル・撮影会・ロケ地のマスタは触らない（入力した情報は残す）。
 */
export async function deleteShootRecord(source: 'slot' | 'history', id: string): Promise<void> {
  if (source === 'history') {
    const history = await db.shoot_history.get(id)
    if (!history || history.deleted_at) throw new Error('撮影が見つかりませんでした')
    await softDeleteRow('shoot_history', id)
    return
  }
  const slot = await db.slots.get(id)
  if (!slot || slot.deleted_at) throw new Error('撮影が見つかりませんでした')
  await softDeleteRow('slots', id)
  const remaining = await db.slots
    .where('session_id')
    .equals(slot.session_id)
    .filter((s) => s.id !== id && !s.deleted_at)
    .count()
  if (remaining === 0) await softDeleteRow('sessions', slot.session_id)
}

/**
 * 過去の撮影を非表示にする。検索・統計・ダッシュボードの対象から外すだけで、データは消さない。
 * 戻すときは restoreShootRecord。
 */
export async function hideShootRecord(source: 'slot' | 'history', id: string): Promise<void> {
  await setHidden(source, id, new Date().toISOString())
}

/** 非表示にした撮影を、再び検索・統計の対象に戻す */
export async function restoreShootRecord(source: 'slot' | 'history', id: string): Promise<void> {
  await setHidden(source, id, null)
}

async function setHidden(source: 'slot' | 'history', id: string, hiddenAt: string | null) {
  const row = source === 'history' ? await db.shoot_history.get(id) : await db.slots.get(id)
  if (!row || row.deleted_at) throw new Error('撮影が見つかりませんでした')
  await updateRow(source === 'history' ? 'shoot_history' : 'slots', id, { hidden_at: hiddenAt })
}
