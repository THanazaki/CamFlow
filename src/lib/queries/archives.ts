import { db } from '@/lib/db'
import type { LocalShootHistory, LocalSession, LocalSlot, LocalVenue } from '@/lib/db/types'
import type { FeePaymentTiming } from '@/lib/fee-payment'
import { linkModelName } from '@/lib/model-link-name'
import type { PlaceCategory } from '@/lib/place-category'
import { DEFAULT_SHOOT_CATEGORY, fallbackShootTitle, type ShootCategory } from '@/lib/shoot-category'
import { isSlotFinished } from '@/lib/slot-time'

import { toTime } from './shoots'

export type ShootSource = 'slot' | 'history'

/**
 * 撮影情報検索の1行。運用フロー（枠）と過去撮影登録を同じ形にそろえたもの。
 * サーバ側の v_shoot_history_all に当たる。
 */
export interface ShootRecord {
  source: ShootSource
  /** slots.id または shoot_history.id */
  id: string
  shootDate: string
  title: string
  /** 撮影会名。撮影会名を空にして登録した撮影は null（title は自動で付いたもの） */
  eventName: string | null
  memo: string | null
  shootCategory: ShootCategory | null
  concept: string | null
  placeCategory: PlaceCategory | null
  venueName: string | null
  /** 2か所目以降のロケ地名（屋外の過去撮影のみ）。名前はマスタの今の名前 */
  extraVenueNames: string[]
  /** 当時の名義（登録・確定で入力した名前。改名後も変わらない）。表示と編集フォームの初期値に使う */
  modelNames: string[]
  /** 今のモデル名（modelNames と同じ順）。モデル単位の統計と検索に使う */
  currentModelNames: string[]
  /** 紐づくモデルの旧名義（model_former_names）。検索だけに使う */
  formerModelNames: string[]
  /** modelNames と同じ順 */
  modelIds: string[]
  /** 撮影会マスタへの紐づけ。撮影会名が未入力の撮影は null */
  organizerId: string | null
  /** 撮影イベントの単位。同じ session の枠は同じ値になる */
  eventKey: string
  /** 非表示にした日時。null は表示中。非表示の撮影は検索・統計・ダッシュボードの対象外 */
  hiddenAt: string | null
  /** 撮影が終わったか。終わるまで保存先ストレージURLは登録できない */
  finished: boolean
  /** 過去の撮影か（過去撮影一覧・検索の対象）。撮影日時を過ぎていれば、終了前でも true。非表示かどうかは含まない */
  past: boolean
  storageUrls: string[]
  /** 物理的な保管先。この画面からは入力しない */
  storagePath: string | null
  // ここから下は運用フローだけ。過去撮影登録では空
  meetingPoint: string | null
  meetingTime: string | null
  startTime: string | null
  endTime: string | null
  shootFee: number
  paymentTiming: FeePaymentTiming | null
  paymentDate: string | null
  /** 確定情報を登録した日時。古い行で無ければ session の更新日時 */
  confirmedAt: string | null
  costumeOptions: string | null
  shootingMethodOptions: string | null
}

export interface ShootSearchConditions {
  eventName: string
  modelName: string
  /** 撮影日の範囲（YYYY-MM-DD）。空なら指定なし */
  dateFrom: string
  dateTo: string
  venueName: string
}

export const EMPTY_SHOOT_SEARCH: ShootSearchConditions = {
  eventName: '',
  modelName: '',
  dateFrom: '',
  dateTo: '',
  venueName: '',
}

async function loadTables() {
  const [sessions, slots, histories, slotModels, historyModels, models, venues, formerNames, historyVenues] = await Promise.all([
    db.sessions.toArray(),
    db.slots.toArray(),
    db.shoot_history.toArray(),
    db.slot_models.toArray(),
    db.shoot_history_models.toArray(),
    db.models.toArray(),
    db.venues.toArray(),
    db.model_former_names.toArray(),
    db.shoot_history_venues.toArray(),
  ])
  return { sessions, slots, histories, slotModels, historyModels, models, venues, formerNames, historyVenues }
}

type Tables = Awaited<ReturnType<typeof loadTables>>

/** 過去撮影ごとの追加ロケ地名（登録順）。削除済みの場所は出さない */
function extraVenueNamesBy(t: Tables): Map<string, string[]> {
  const nameById = new Map(t.venues.filter((v) => !v.deleted_at).map((v) => [v.id, v.name]))
  const result = new Map<string, string[]>()
  // 同じミリ秒に作った行は作成日時が並ぶので、場所の名前で順を決める（毎回同じ並びにする）
  const links = [...t.historyVenues].sort(
    (a, b) =>
      a.created_at.localeCompare(b.created_at) ||
      (nameById.get(a.venue_id) ?? '').localeCompare(nameById.get(b.venue_id) ?? '', 'ja'),
  )
  for (const link of links) {
    const name = nameById.get(link.venue_id)
    if (!name) continue
    result.set(link.shoot_history_id, [...(result.get(link.shoot_history_id) ?? []), name])
  }
  return result
}

interface RecordModel {
  id: string
  /** 登録時の名義。過去の撮影にはこちらを出す */
  name: string
  /** 今のモデル名。編集フォームの初期値や統計はこちら（名前でモデルを引き直すため） */
  currentName: string
  /** 旧名義。検索用 */
  formerNames: string[]
}

/** 紐づく行からモデルを引くための表。削除済みのモデルも過去の記録として名前を出す */
function modelsBy<K extends string>(
  links: ({ model_id: string; model_name?: string | null } & Record<K, string>)[],
  key: K,
  models: Tables['models'],
  formerNames: Tables['formerNames'],
): Map<string, RecordModel[]> {
  const nameById = new Map(models.map((m) => [m.id, m.name]))
  const formerById = new Map<string, string[]>()
  for (const f of formerNames) {
    formerById.set(f.model_id, [...(formerById.get(f.model_id) ?? []), f.name])
  }
  const result = new Map<string, RecordModel[]>()
  for (const link of links) {
    const name = nameById.get(link.model_id)
    if (!name) continue
    result.set(link[key], [
      ...(result.get(link[key]) ?? []),
      { id: link.model_id, name: linkModelName(link, { name }), currentName: name, formerNames: formerById.get(link.model_id) ?? [] },
    ])
  }
  return result
}

function venueNameOf(
  row: { venue_id: string | null; venue_name: string | null },
  venues: Map<string, LocalVenue>,
): string | null {
  return row.venue_id ? (venues.get(row.venue_id)?.name ?? row.venue_name) : row.venue_name
}

/**
 * 撮影会名。撮影会名を空にして登録すると、タイトルにはコンセプトか「葵 撮影」のような自動の名前が入る
 * （`title = 撮影会名 || コンセプト || fallbackShootTitle`）。
 * - 撮影会マスタに紐づいていれば、撮影会名を入力している
 * - 紐づいていなければ（撮影会名が空か、撮影会の自動登録より前の行）、タイトルがコンセプトか
 *   自動の名前と同じときだけ撮影会名は空だったとみなす
 */
export function eventNameOf(row: {
  title: string
  concept: string | null
  shootCategory: ShootCategory | null
  modelNames: string[]
  organizerId: string | null
}): string | null {
  if (row.organizerId) return row.title
  const auto = fallbackShootTitle(row.shootCategory ?? DEFAULT_SHOOT_CATEGORY, row.modelNames[0] ?? '')
  if (row.title === auto || (row.concept && row.title === row.concept)) return null
  return row.title
}

/** 過去の撮影として扱う枠か。撮影済み、または撮影日時を過ぎた枠 */
function isPastSlot(slot: LocalSlot, now: Date): boolean {
  return slot.shoot_status === 'shot' || slot.start_at < now.toISOString()
}

function fromSlot(
  slot: LocalSlot,
  session: LocalSession,
  models: RecordModel[],
  venues: Map<string, LocalVenue>,
  now: Date = new Date(),
): ShootRecord {
  // 予約から作った枠のローカル行には planned_minutes が無いことがある。サーバの既定値で補う。
  // 補わないと toISOString が例外を投げ、この1件のために検索全体が止まる
  const minutes = slot.planned_minutes ?? 30
  const end = new Date(new Date(slot.start_at).getTime() + minutes * 60_000)
  const record: Omit<ShootRecord, 'eventName'> = {
    source: 'slot',
    id: slot.id,
    shootDate: session.session_date,
    title: session.title,
    shootCategory: session.shoot_category ?? null,
    concept: session.concept ?? null,
    placeCategory: session.place_category ?? null,
    venueName: venueNameOf(session, venues),
    extraVenueNames: [],
    modelNames: models.map((m) => m.name),
    currentModelNames: models.map((m) => m.currentName),
    formerModelNames: models.flatMap((m) => m.formerNames),
    modelIds: models.map((m) => m.id),
    organizerId: session.organizer_id ?? null,
    eventKey: `session:${session.id}`,
    hiddenAt: slot.hidden_at ?? null,
    finished: isSlotFinished(slot),
    past: isPastSlot(slot, now),
    storageUrls: slot.storage_urls ?? [],
    storagePath: slot.storage_path ?? null,
    meetingPoint: session.meeting_point ?? null,
    memo: session.memo ?? null,
    meetingTime: slot.meeting_at ? toTime(slot.meeting_at) : null,
    startTime: toTime(slot.start_at),
    endTime: toTime(end.toISOString()),
    // 予約から作った枠のローカル行には booking_fee が無いことがある
    shootFee: Number(slot.booking_fee ?? 0),
    paymentTiming: slot.fee_payment_timing ?? null,
    paymentDate: slot.fee_payment_date ?? null,
    confirmedAt: session.confirmed_at ?? session.updated_at ?? null,
    costumeOptions: slot.costume_options ?? null,
    shootingMethodOptions: slot.shooting_method_options ?? null,
  }
  return { ...record, eventName: eventNameOf(record) }
}

function fromHistory(
  history: LocalShootHistory,
  models: RecordModel[],
  venues: Map<string, LocalVenue>,
  extraVenueNames: string[] = [],
): ShootRecord {
  const record: Omit<ShootRecord, 'eventName'> = {
    source: 'history',
    id: history.id,
    shootDate: history.shoot_date,
    title: history.title,
    shootCategory: history.shoot_category ?? null,
    concept: history.concept ?? null,
    placeCategory: history.place_category ?? null,
    venueName: venueNameOf(history, venues),
    extraVenueNames,
    modelNames: models.map((m) => m.name),
    currentModelNames: models.map((m) => m.currentName),
    formerModelNames: models.flatMap((m) => m.formerNames),
    modelIds: models.map((m) => m.id),
    organizerId: history.organizer_id ?? null,
    eventKey: `history:${history.id}`,
    hiddenAt: history.hidden_at ?? null,
    finished: true,
    past: true,
    storageUrls: history.storage_urls ?? [],
    storagePath: history.storage_path ?? null,
    meetingPoint: null,
    memo: history.memo ?? null,
    meetingTime: null,
    startTime: history.start_at ? toTime(history.start_at) : null,
    endTime: history.end_at ? toTime(history.end_at) : null,
    shootFee: 0,
    paymentTiming: null,
    paymentDate: null,
    confirmedAt: null,
    costumeOptions: null,
    shootingMethodOptions: null,
  }
  return { ...record, eventName: eventNameOf(record) }
}

/** 詳細・編集の対象になる枠か。予約段階のものと、中止・不参加は扱わない */
function isConfirmedSlot(slot: LocalSlot, session: LocalSession): boolean {
  if (slot.deleted_at || session.deleted_at) return false
  if (slot.shoot_status === 'cancelled' || slot.shoot_status === 'no_show') return false
  return (
    slot.shoot_status === 'shot' || session.status === 'confirmed' || session.status === 'done'
  )
}

/**
 * 検索の対象になる過去の撮影を、撮影日の新しい順に返す。
 *
 * 運用フローの枠は `shoot_status = 'shot'` に加え、確定済みで撮影日時を過ぎたものも含める。
 * サーバ側の v_shoot_history_all は前者だけだが、撮影済みへ変更する画面がまだ無いので、
 * それに合わせると確定撮影情報入力で登録した撮影が検索に一切出なくなる。
 */
export async function loadShootArchive(now: Date = new Date()): Promise<ShootRecord[]> {
  const t = await loadTables()
  const sessionMap = new Map(t.sessions.map((s) => [s.id, s]))
  const venueMap = new Map(t.venues.map((v) => [v.id, v]))
  const modelsBySlot = modelsBy(t.slotModels, 'slot_id', t.models, t.formerNames)
  const modelsByHistory = modelsBy(t.historyModels, 'shoot_history_id', t.models, t.formerNames)
  const extraVenues = extraVenueNamesBy(t)

  const slotRecords = t.slots.flatMap((slot) => {
    const session = sessionMap.get(slot.session_id)
    if (!session || !isConfirmedSlot(slot, session)) return []
    if (slot.hidden_at) return []
    if (!isPastSlot(slot, now)) return []
    return [fromSlot(slot, session, modelsBySlot.get(slot.id) ?? [], venueMap, now)]
  })
  const historyRecords = t.histories
    .filter((h) => !h.deleted_at && !h.hidden_at)
    .map((h) => fromHistory(h, modelsByHistory.get(h.id) ?? [], venueMap, extraVenues.get(h.id) ?? []))

  return [...slotRecords, ...historyRecords].sort((a, b) => {
    const byDate = b.shootDate.localeCompare(a.shootDate)
    return byDate !== 0 ? byDate : (b.startTime ?? '').localeCompare(a.startTime ?? '')
  })
}

/**
 * 非表示にした過去の撮影を、非表示にした新しい順に返す。
 * 検索・統計の対象外だが、ここから戻せる（`restoreShootRecord`）。
 */
export async function loadHiddenShoots(): Promise<ShootRecord[]> {
  const t = await loadTables()
  const sessionMap = new Map(t.sessions.map((s) => [s.id, s]))
  const venueMap = new Map(t.venues.map((v) => [v.id, v]))
  const modelsBySlot = modelsBy(t.slotModels, 'slot_id', t.models, t.formerNames)
  const modelsByHistory = modelsBy(t.historyModels, 'shoot_history_id', t.models, t.formerNames)
  const extraVenues = extraVenueNamesBy(t)

  const slotRecords = t.slots.flatMap((slot) => {
    const session = sessionMap.get(slot.session_id)
    if (!slot.hidden_at || !session || !isConfirmedSlot(slot, session)) return []
    return [fromSlot(slot, session, modelsBySlot.get(slot.id) ?? [], venueMap)]
  })
  const historyRecords = t.histories
    .filter((h) => !h.deleted_at && h.hidden_at)
    .map((h) => fromHistory(h, modelsByHistory.get(h.id) ?? [], venueMap, extraVenues.get(h.id) ?? []))

  return [...slotRecords, ...historyRecords].sort((a, b) =>
    (b.hiddenAt ?? '').localeCompare(a.hiddenAt ?? ''),
  )
}

/**
 * 撮影予定。確定済みで、まだ撮影日時になっていない枠を撮影日の古い順に返す。
 * loadShootArchive と合わせると、確定済みの枠がちょうど1回ずつ現れる（予約段階・中止・不参加は含めない）。
 */
export async function loadUpcomingShoots(now: Date = new Date()): Promise<ShootRecord[]> {
  const t = await loadTables()
  const sessionMap = new Map(t.sessions.map((s) => [s.id, s]))
  const venueMap = new Map(t.venues.map((v) => [v.id, v]))
  const modelsBySlot = modelsBy(t.slotModels, 'slot_id', t.models, t.formerNames)

  return t.slots
    .flatMap((slot) => {
      const session = sessionMap.get(slot.session_id)
      if (!session || !isConfirmedSlot(slot, session)) return []
      // loadShootArchive の条件のちょうど裏返し
      if (slot.hidden_at || isPastSlot(slot, now)) return []
      return [fromSlot(slot, session, modelsBySlot.get(slot.id) ?? [], venueMap, now)]
    })
    .sort((a, b) => a.shootDate.localeCompare(b.shootDate))
}

/** 詳細・編集の1件。見つからなければ null */
export async function loadShootRecord(source: ShootSource, id: string): Promise<ShootRecord | null> {
  const t = await loadTables()
  const venueMap = new Map(t.venues.map((v) => [v.id, v]))

  if (source === 'history') {
    const history = t.histories.find((h) => h.id === id && !h.deleted_at)
    if (!history) return null
    return fromHistory(
      history,
      modelsBy(t.historyModels, 'shoot_history_id', t.models, t.formerNames).get(id) ?? [],
      venueMap,
      extraVenueNamesBy(t).get(id) ?? [],
    )
  }

  const slot = t.slots.find((s) => s.id === id)
  const session = slot && t.sessions.find((s) => s.id === slot.session_id)
  if (!slot || !session || !isConfirmedSlot(slot, session)) return null
  return fromSlot(slot, session, modelsBy(t.slotModels, 'slot_id', t.models, t.formerNames).get(id) ?? [], venueMap)
}

function includes(value: string | null, keyword: string): boolean {
  const k = keyword.trim().toLowerCase()
  return !k || (value ?? '').toLowerCase().includes(k)
}

/** 条件はすべて AND。文字の条件は部分一致で、大文字小文字を区別しない */
export function filterShootArchive(
  records: ShootRecord[],
  c: ShootSearchConditions,
): ShootRecord[] {
  return records.filter(
    (r) =>
      includes(r.title, c.eventName) &&
      (!c.modelName.trim() || [...r.modelNames, ...r.currentModelNames, ...r.formerModelNames].some((name) => includes(name, c.modelName))) &&
      (!c.venueName.trim() || [r.venueName, ...r.extraVenueNames].some((name) => includes(name, c.venueName))) &&
      (!c.dateFrom || r.shootDate >= c.dateFrom) &&
      (!c.dateTo || r.shootDate <= c.dateTo),
  )
}

/** 詳細・編集画面の URL */
export function shootRecordHref(
  page: 'detail' | 'edit',
  record: Pick<ShootRecord, 'source' | 'id'>,
): string {
  return `/archives/search/${page}?source=${record.source}&id=${encodeURIComponent(record.id)}`
}
