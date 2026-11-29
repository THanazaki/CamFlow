import type { ReservationInput } from '@/lib/actions/reservations'
import { db } from '@/lib/db'
import { linkModelName } from '@/lib/model-link-name'
import type { FeePaymentTiming } from '@/lib/fee-payment'
import type { Enums } from '@/types/database'
import { DEFAULT_SHOOT_CATEGORY } from '@/lib/shoot-category'

/** 予約スケジュール画面の1行 */
export interface ReservationRow {
  sessionId: string
  /** 予約受付の開始日時。未設定の予約は末尾に回す */
  bookingOpensAt: string | null
  bookingMethod: Enums<'booking_method'> | null
  bookingContact: string | null
  shootDate: string
  modelNames: string[]
  concept: string | null
  venueName: string | null
  title: string
  /** 撮影料（円）。未入力は0 */
  shootFee: number
  paymentTiming: FeePaymentTiming | null
  paymentDate: string | null
  costumeOptions: string | null
  shootingMethodOptions: string | null
  memo: string | null
  /** 予約失敗の理由。未入力は null */
  failureReason: string | null
  /** 予約失敗にした予約。撮影日当日までは予約成功に変えられる */
  failed: boolean
}

/**
 * 可否がまだ決まっていない予約を、受付開始が早い順に返す。
 *
 * 残り時間は1秒ごとに変わるので、ここでは計算しない（毎秒 IndexedDB を
 * 読み直すことになるため）。画面側で bookingOpensAt から出す。
 */
export async function loadReservationSchedule(): Promise<ReservationRow[]> {
  const [sessions, slots, slotModels, models, venues] = await Promise.all([
    db.sessions.toArray(),
    db.slots.toArray(),
    db.slot_models.toArray(),
    db.models.toArray(),
    db.venues.toArray(),
  ])

  const modelMap = new Map(models.map((m) => [m.id, m]))
  const venueMap = new Map(venues.map((v) => [v.id, v]))

  // session → そこに紐づくモデル名
  const slotsBySession = new Map<string, string[]>()
  for (const slot of slots) {
    if (slot.deleted_at) continue
    const list = slotsBySession.get(slot.session_id) ?? []
    list.push(slot.id)
    slotsBySession.set(slot.session_id, list)
  }
  const modelNamesBySlot = new Map<string, string[]>()
  for (const sm of slotModels) {
    const model = modelMap.get(sm.model_id)
    if (!model) continue
    const name = linkModelName(sm, model)
    const list = modelNamesBySlot.get(sm.slot_id) ?? []
    list.push(name)
    modelNamesBySlot.set(sm.slot_id, list)
  }

  const today = localDateString(new Date())

  return (
    sessions
      .filter((s) => !s.deleted_at && s.status === 'planned')
      .map((s) => {
        const slotIds = slotsBySession.get(s.id) ?? []
        const names = [...new Set(slotIds.flatMap((id) => modelNamesBySlot.get(id) ?? []))]
        // 予約の枠は1つ（確定撮影情報入力の候補と同じく枠番号の若い枠を見る）
        const slot = slots
          .filter((sl) => !sl.deleted_at && sl.session_id === s.id)
          .sort((a, b) => a.slot_no - b.slot_no)[0]
        return {
          sessionId: s.id,
          bookingOpensAt: s.booking_opens_at,
          bookingMethod: s.booking_method,
          bookingContact: s.booking_contact,
          shootDate: s.session_date,
          modelNames: names,
          concept: s.concept,
          venueName: s.venue_id ? (venueMap.get(s.venue_id)?.name ?? s.venue_name) : s.venue_name,
          title: s.title,
          shootFee: Number(slot?.booking_fee ?? 0),
          paymentTiming: slot?.fee_payment_timing ?? null,
          paymentDate: slot?.fee_payment_date ?? null,
          costumeOptions: slot?.costume_options ?? null,
          shootingMethodOptions: slot?.shooting_method_options ?? null,
          memo: s.memo ?? null,
          failureReason: s.booking_failure_reason ?? null,
          failed: slot?.shoot_status === 'cancelled',
        }
      })
      // 予約失敗は撮影日当日まで残し、過ぎたら予約スケジュールから外す
      .filter((r) => !r.failed || r.shootDate >= today)
      .sort((a, b) => {
        // 受付開始が未設定のものは末尾
        if (a.bookingOpensAt === null) return b.bookingOpensAt === null ? 0 : 1
        if (b.bookingOpensAt === null) return -1
        return a.bookingOpensAt.localeCompare(b.bookingOpensAt)
      })
  )
}

function localDateString(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 入力補助（datalist）用の候補 */
export async function loadSuggestions(): Promise<{
  models: string[]
  venues: string[]
  events: string[]
}> {
  const [models, venues, sessions, histories] = await Promise.all([
    db.models.toArray(),
    db.venues.toArray(),
    db.sessions.toArray(),
    db.shoot_history.toArray(),
  ])
  return {
    // 撮影会が違えば同じ名前のモデルが複数いるので、候補は名前で重複を除く
    models: [...new Set(models.filter((m) => !m.deleted_at).map((m) => m.name))],
    venues: venues.filter((v) => !v.deleted_at).map((v) => v.name),
    // 同じ撮影会に何度も申し込むので、過去に使った撮影会名を候補に出す
    events: [
      // 撮影会名を入力した撮影だけ。入力が無い撮影の title はコンセプトなどの代わりの名前なので候補にしない
      ...new Set(
        [...sessions, ...histories].filter((s) => !s.deleted_at && s.organizer_id).map((s) => s.title),
      ),
    ].sort(),
  }
}

/** ISO の日時を datetime-local の値（ローカル時刻の YYYY-MM-DDTHH:mm）にする */
function toDateTimeLocal(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 予約の編集画面に入れる、登録済みの内容。
 * 可否が決まった予約と、無い予約は null（編集できない）。
 */
export async function loadReservationInput(sessionId: string): Promise<ReservationInput | null> {
  const session = await db.sessions.get(sessionId)
  if (!session || session.deleted_at || session.status !== 'planned') return null

  const slot = (await db.slots.where('session_id').equals(sessionId).toArray())
    .filter((s) => !s.deleted_at)
    .sort((a, b) => a.slot_no - b.slot_no)[0]
  const links = slot ? await db.slot_models.where('slot_id').equals(slot.id).toArray() : []
  const linkedModels = await db.models.bulkGet(links.map((l) => l.model_id))
  // 編集フォームには当時の名義を入れる（保存し直しても名義が変わらないように）
  const names = links.flatMap((link, i) => {
    const model = linkedModels[i]
    // 2人目以降は、削除したモデルを出さない
    return model && (i === 0 || !model.deleted_at) ? [linkModelName(link, model)] : []
  })
  const organizer = session.organizer_id ? await db.organizers.get(session.organizer_id) : undefined
  const venue = session.venue_id ? await db.venues.get(session.venue_id) : undefined

  return {
    memo: session.memo ?? '',
    // 撮影会名は撮影会マスタの名前。未入力で作った予約は紐づいていないので空
    eventName: organizer && !organizer.deleted_at ? organizer.name : '',
    shootCategory: session.shoot_category ?? DEFAULT_SHOOT_CATEGORY,
    modelName: names[0] ?? '',
    extraModelNames: names.slice(1),
    concept: session.concept ?? '',
    venueName: venue && !venue.deleted_at ? venue.name : (session.venue_name ?? ''),
    shootDate: session.session_date,
    bookingOpensAt: toDateTimeLocal(session.booking_opens_at),
    bookingClosesAt: toDateTimeLocal(session.booking_closes_at),
    bookingMethod: session.booking_method ?? 'page',
    bookingContact: session.booking_contact ?? '',
    shootFee: slot && Number(slot.booking_fee) > 0 ? String(Number(slot.booking_fee)) : '',
    costumeOptions: slot?.costume_options ?? '',
    shootingMethodOptions: slot?.shooting_method_options ?? '',
    paymentTiming: slot?.fee_payment_timing ?? null,
    paymentDate: slot?.fee_payment_date ?? '',
  }
}

/** 予約成否分析の1行（モデル別） */
export interface ReservationOutcomeRow {
  modelId: string
  modelName: string
  successCount: number
  failureCount: number
  /** 予約開始日時（ISO）。無ければ null */
  lastSuccessAt: string | null
  lastFailureAt: string | null
  /** 最近の失敗（lastFailureAt の予約）の理由。未入力なら null */
  lastFailureReason: string | null
}

/**
 * 予約情報に入れたモデルごとの、予約成功・予約失敗の回数と最近の日時。モデル単位の集計なので名前は今の名前。
 *
 * 予約情報入力を通した撮影（`booking_method` か `booking_opens_at` がある）だけを数える。
 * - 予約失敗: 予約中のまま枠が中止の予約（予約スケジュールの「予約失敗」）
 * - 予約成功: 確定・撮影済み、または確定後に中止した撮影（予約成功を押しただけで未確定のものは数えない）
 * 成否を決めた日時は持っていないため、「日時」は予約開始日時で出す。未入力の予約は回数だけ数える。
 * 失敗の理由は予約開始日時が最も新しい失敗のもの。どれも未入力なら、撮影日が最も新しい失敗のもの。
 * 撮影日を過ぎて予約スケジュールから消えた予約失敗も数える。
 */
export async function loadReservationOutcomes(): Promise<ReservationOutcomeRow[]> {
  const [sessions, slots, slotModels, models] = await Promise.all([
    db.sessions.toArray(),
    db.slots.toArray(),
    db.slot_models.toArray(),
    db.models.toArray(),
  ])
  const modelMap = new Map(models.map((m) => [m.id, m]))
  const rows = new Map<string, ReservationOutcomeRow>()
  // モデルごとの、理由を出す失敗の新しさ（予約開始日時、撮影日の順に比べる）
  const reasonKeys = new Map<string, string>()

  for (const session of sessions) {
    // 予約開始日時は任意なので、予約情報入力で必ず入る申込方法でも判定する
    if (session.deleted_at || !(session.booking_method || session.booking_opens_at)) continue
    const slot = slots
      .filter((sl) => !sl.deleted_at && sl.session_id === session.id)
      .sort((a, b) => a.slot_no - b.slot_no)[0]
    if (!slot) continue

    let result: 'success' | 'failure' | null = null
    if (session.status === 'planned') {
      if (slot.shoot_status === 'cancelled') result = 'failure'
    } else {
      result = 'success'
    }
    if (!result) continue

    for (const link of slotModels.filter((sm) => sm.slot_id === slot.id)) {
      const model = modelMap.get(link.model_id)
      if (!model) continue
      const row = rows.get(model.id) ?? {
        modelId: model.id,
        modelName: model.name,
        successCount: 0,
        failureCount: 0,
        lastSuccessAt: null,
        lastFailureAt: null,
        lastFailureReason: null,
      }
      const at = session.booking_opens_at
      if (result === 'success') {
        row.successCount++
        if (at && (!row.lastSuccessAt || at > row.lastSuccessAt)) row.lastSuccessAt = at
      } else {
        row.failureCount++
        if (at && (!row.lastFailureAt || at > row.lastFailureAt)) row.lastFailureAt = at
        // 区切りの空白は数字より前に並ぶので、予約開始日時が未入力の失敗は後回しになる
        const key = `${at ?? ''} ${session.session_date}`
        const latestKey = reasonKeys.get(model.id)
        if (latestKey === undefined || key > latestKey) {
          reasonKeys.set(model.id, key)
          row.lastFailureReason = session.booking_failure_reason?.trim() || null
        }
      }
      rows.set(model.id, row)
    }
  }

  const latest = (r: ReservationOutcomeRow) =>
    [r.lastSuccessAt, r.lastFailureAt].filter(Boolean).sort().at(-1) ?? ''
  return [...rows.values()].sort(
    (a, b) => latest(b).localeCompare(latest(a)) || a.modelName.localeCompare(b.modelName, 'ja'),
  )
}
