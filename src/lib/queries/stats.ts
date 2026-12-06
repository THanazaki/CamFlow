import { db } from '@/lib/db'

import { loadShootArchive, loadUpcomingShoots, type ShootRecord } from './archives'

/** モデル別の全撮影データ */
export interface ModelHistoryStat {
  id: string
  name: string
  /** 読み（50音のタブ分けに使う）。マスタに無い・未入力なら null */
  nameKana: string | null
  /** 撮影回数。撮影イベントの数で、同じイベントの枠は1回と数える */
  shootCount: number
  /** うち個撮（撮影区分が個撮）の回数。数え方は撮影回数と同じ */
  soloCount: number
  /** 撮影予定回数。確定済みでまだ撮影日時になっていない撮影イベントの数（数え方は撮影回数と同じ） */
  plannedCount: number
  /** 撮影予定しか無いモデルは null */
  firstDate: string | null
  lastDate: string | null
}

/** 撮影会別の全撮影データ */
export interface OrganizerHistoryStat {
  id: string
  name: string
  /** 読み（50音のタブ分けに使う）。未入力なら null */
  nameKana: string | null
  /** 撮影したモデルの人数。同じモデルは1人と数える */
  modelCount: number
  /** 撮影予定のモデルの人数。同じモデルは1人と数える */
  plannedModelCount: number
  /** 撮影会利用回数。その撮影会の撮影イベントの数（同じイベントの枠は1回、モデルなしの撮影も数える） */
  useCount: number
  /** うち個撮（撮影区分が個撮）の撮影イベントの数。ランキングで使う */
  soloCount: number
  /** 撮影会利用予定回数。確定済みでまだ撮影日時になっていない撮影イベントの数 */
  plannedUseCount: number
  /** 撮影予定しか無い撮影会は null */
  firstDate: string | null
  lastDate: string | null
}

export interface HistoryStats {
  models: ModelHistoryStat[]
  organizers: OrganizerHistoryStat[]
}

interface Bucket {
  id: string
  name: string
  /** 過去の撮影で数えるもの */
  items: Set<string>
  /** 撮影予定で数えるもの */
  planned: Set<string>
  /** 撮影会の利用回数用。撮影イベント（eventKey）の集合 */
  events: Set<string>
  plannedEvents: Set<string>
  /** 個撮の撮影イベント（eventKey）の集合 */
  solo: Set<string>
  firstDate: string | null
  lastDate: string | null
}

function bucketOf(buckets: Map<string, Bucket>, id: string, name: string): Bucket {
  let bucket = buckets.get(id)
  if (!bucket) {
    bucket = {
      id,
      name,
      items: new Set(),
      planned: new Set(),
      events: new Set(),
      plannedEvents: new Set(),
      solo: new Set(),
      firstDate: null,
      lastDate: null,
    }
    buckets.set(id, bucket)
  }
  return bucket
}

function addPast(bucket: Bucket, date: string, items: string[]): void {
  for (const item of items) bucket.items.add(item)
  if (!bucket.firstDate || date < bucket.firstDate) bucket.firstDate = date
  if (!bucket.lastDate || date > bucket.lastDate) bucket.lastDate = date
}

/** 50音順（読み、無ければ名前）。読みが同じなら名前の順 */
function byKanaName(
  a: { name: string; nameKana: string | null },
  b: { name: string; nameKana: string | null },
): number {
  return (
    (a.nameKana?.trim() || a.name).localeCompare(b.nameKana?.trim() || b.name, 'ja') ||
    a.name.localeCompare(b.name, 'ja')
  )
}

/**
 * 全撮影データ。対象は撮影情報検索と同じ（loadShootArchive）で、数が画面ごとに食い違わない。
 * 撮影予定は確定済みでまだ撮影日時になっていない撮影（loadUpcomingShoots）。予約段階のものは含めない。
 * 撮影会別は撮影会マスタに紐づく撮影だけを数える。撮影会名が未入力の撮影のタイトルは
 * 「葵 撮影」のような自動のものなので、撮影会として扱えない。
 */
export async function loadHistoryStats(now: Date = new Date()): Promise<HistoryStats> {
  const [records, upcoming, organizers, modelRows] = await Promise.all([
    loadShootArchive(now),
    loadUpcomingShoots(now),
    db.organizers.toArray(),
    db.models.toArray(),
  ])
  const modelKana = new Map(modelRows.map((m) => [m.id, m.name_kana ?? null]))
  const organizerKana = new Map(organizers.map((o) => [o.id, o.name_kana ?? null]))
  const organizerNames = new Map(organizers.map((o) => [o.id, o.name]))

  const models = new Map<string, Bucket>()
  const orgs = new Map<string, Bucket>()
  const organizerBucket = (record: ShootRecord) => {
    const name = record.organizerId && organizerNames.get(record.organizerId)
    return record.organizerId && name ? bucketOf(orgs, record.organizerId, name) : null
  }

  for (const record of records) {
    record.modelIds.forEach((modelId, i) => {
      const bucket = bucketOf(models, modelId, record.currentModelNames[i])
      addPast(bucket, record.shootDate, [record.eventKey])
      if (record.shootCategory === 'solo') bucket.solo.add(record.eventKey)
    })
    const org = organizerBucket(record)
    if (org) {
      addPast(org, record.shootDate, record.modelIds)
      org.events.add(record.eventKey)
      if (record.shootCategory === 'solo') org.solo.add(record.eventKey)
    }
  }

  for (const record of upcoming) {
    record.modelIds.forEach((modelId, i) => {
      bucketOf(models, modelId, record.currentModelNames[i]).planned.add(record.eventKey)
    })
    const org = organizerBucket(record)
    if (org) {
      for (const modelId of record.modelIds) org.planned.add(modelId)
      org.plannedEvents.add(record.eventKey)
    }
  }

  return {
    // モデルは50音順（読み、無ければ名前）。読みが同じなら名前の順
    models: [...models.values()]
      .map(({ id, name, items, solo, planned, firstDate, lastDate }) => ({
        id,
        name,
        nameKana: modelKana.get(id) ?? null,
        shootCount: items.size,
        soloCount: solo.size,
        plannedCount: planned.size,
        firstDate,
        lastDate,
      }))
      .sort(byKanaName),
    // 撮影会も完全に50音順（読み、無ければ名前）
    organizers: [...orgs.values()]
      .map(({ id, name, items, planned, events, solo, plannedEvents, firstDate, lastDate }) => ({
        id,
        name,
        nameKana: organizerKana.get(id) ?? null,
        modelCount: items.size,
        plannedModelCount: planned.size,
        useCount: events.size,
        soloCount: solo.size,
        plannedUseCount: plannedEvents.size,
        firstDate,
        lastDate,
      }))
      .sort(byKanaName),
  }
}

/** ダッシュボードのグラフ用。過去11か月（今月を含む）＋翌月の集計 */
export interface MonthlyStat {
  /** YYYY-MM */
  month: string
  /** 撮影回数（撮影済み）。撮影イベントの数で、同じイベントの枠は1回と数える */
  shootCount: number
  /** 撮影料の合計（撮影済み） */
  fee: number
  /** 撮影予定の回数。確定済みでまだ撮影日時になっていない撮影イベントの数 */
  plannedCount: number
  /** 撮影予定の撮影料の合計 */
  plannedFee: number
}

export interface ModelCountStat {
  id: string
  name: string
  shootCount: number
  /** 撮影予定の回数 */
  plannedCount: number
}

export interface DashboardCharts {
  months: MonthlyStat[]
  /** 撮影済み＋予定の回数が多い順（最大 MODEL_CHART_LIMIT 人）。同じ回数なら名前の順 */
  models: ModelCountStat[]
  /** 期間内の撮影（予定を含む）に出たモデルの人数（上位に入りきらない分を含む） */
  modelTotal: number
}

export const MODEL_CHART_LIMIT = 10

/** 今月を含む過去 past か月と、翌月から後ろ future か月の YYYY-MM（古い順） */
export function chartMonths(now: Date, past = 11, future = 1): string[] {
  return Array.from({ length: past + future }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (past - 1) + i, 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
}

/** 撮影情報検索と同じ対象（loadShootArchive）と、撮影予定（loadUpcomingShoots）を数える。画面ごとに数がずれない */
export async function loadDashboardCharts(now: Date = new Date()): Promise<DashboardCharts> {
  const [records, upcoming] = await Promise.all([loadShootArchive(now), loadUpcomingShoots(now)])
  return buildDashboardCharts(records, upcoming, now)
}

/**
 * 撮影料を数える月（YYYY-MM）。支払済みは確定情報を登録した月、事前は支払日の月、
 * 当日と未選択は撮影日の月。事前で支払日が未入力のときも撮影日の月にする
 */
export function feeMonth(record: ShootRecord): string | null {
  const date =
    record.paymentTiming === 'paid'
      ? (record.confirmedAt ? toLocalDate(record.confirmedAt) : record.shootDate)
      : record.paymentTiming === 'in_advance' && record.paymentDate
        ? record.paymentDate
        : record.shootDate
  return date.slice(0, 7)
}

function toLocalDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function buildDashboardCharts(
  records: ShootRecord[],
  upcoming: ShootRecord[],
  now: Date,
): DashboardCharts {
  const keys = chartMonths(now)
  const emptyBucket = () => ({
    events: new Set<string>(),
    fee: 0,
    plannedEvents: new Set<string>(),
    plannedFee: 0,
  })
  const buckets = new Map(keys.map((m) => [m, emptyBucket()]))
  const models = new Map<string, { name: string; events: Set<string>; planned: Set<string> }>()

  const add = (record: ShootRecord, planned: boolean) => {
    const bucket = buckets.get(record.shootDate.slice(0, 7))
    // 撮影料は支払う月に数える（撮影回数は撮影日の月）
    const feeBucket = buckets.get(feeMonth(record) ?? '')
    if (feeBucket) feeBucket[planned ? 'plannedFee' : 'fee'] += record.shootFee
    if (!bucket) return
    if (planned) bucket.plannedEvents.add(record.eventKey)
    else bucket.events.add(record.eventKey)
    record.modelIds.forEach((id, i) => {
      let m = models.get(id)
      if (!m) {
        m = { name: record.currentModelNames[i], events: new Set(), planned: new Set() }
        models.set(id, m)
      }
      ;(planned ? m.planned : m.events).add(record.eventKey)
    })
  }
  records.forEach((r) => add(r, false))
  upcoming.forEach((r) => add(r, true))

  const ranked = [...models].map(([id, m]) => ({
    id,
    name: m.name,
    shootCount: m.events.size,
    plannedCount: m.planned.size,
  }))
  ranked.sort(
    (a, b) =>
      b.shootCount + b.plannedCount - (a.shootCount + a.plannedCount) ||
      a.name.localeCompare(b.name, 'ja'),
  )

  return {
    months: keys.map((month) => {
      const b = buckets.get(month)!
      return {
        month,
        shootCount: b.events.size,
        fee: b.fee,
        plannedCount: b.plannedEvents.size,
        plannedFee: b.plannedFee,
      }
    }),
    models: ranked.slice(0, MODEL_CHART_LIMIT),
    modelTotal: ranked.length,
  }
}

/** 全体情報。通算の数と、月ごとの撮影回数 */
export interface OverviewStats {
  /** 通算撮影モデル数。撮影したモデルの人数（同じモデルは1人） */
  modelCount: number
  /** 通算個撮モデル数。個撮を撮影したモデルの人数 */
  soloModelCount: number
  /** 通算利用撮影回数。撮影会マスタに紐づく撮影イベントの数（撮影会利用回数の合計） */
  useCount: number
  /** 利用した撮影会の数。撮影会マスタに紐づく撮影が1回以上ある撮影会（撮影済みのみ） */
  organizerCount: number
  /** 撮影のある月（新しい月から）。予定だけの月も含む */
  months: { month: string; shootCount: number; plannedCount: number }[]
}

export async function loadOverviewStats(now: Date = new Date()): Promise<OverviewStats> {
  const [records, upcoming] = await Promise.all([loadShootArchive(now), loadUpcomingShoots(now)])
  return buildOverviewStats(records, upcoming)
}

export function buildOverviewStats(records: ShootRecord[], upcoming: ShootRecord[]): OverviewStats {
  const models = new Set<string>()
  const soloModels = new Set<string>()
  const uses = new Set<string>()
  const organizers = new Set<string>()
  const months = new Map<string, { events: Set<string>; planned: Set<string> }>()
  const bucket = (date: string) => {
    const key = date.slice(0, 7)
    let b = months.get(key)
    if (!b) months.set(key, (b = { events: new Set(), planned: new Set() }))
    return b
  }
  for (const r of records) {
    r.modelIds.forEach((id) => {
      models.add(id)
      if (r.shootCategory === 'solo') soloModels.add(id)
    })
    if (r.organizerId) {
      uses.add(r.eventKey)
      organizers.add(r.organizerId)
    }
    bucket(r.shootDate).events.add(r.eventKey)
  }
  for (const r of upcoming) bucket(r.shootDate).planned.add(r.eventKey)
  return {
    modelCount: models.size,
    soloModelCount: soloModels.size,
    useCount: uses.size,
    organizerCount: organizers.size,
    months: [...months]
      .map(([month, b]) => ({ month, shootCount: b.events.size, plannedCount: b.planned.size }))
      .sort((a, b) => b.month.localeCompare(a.month)),
  }
}

/** 撮影料情報の内訳1件 */
export interface FeeBreakdownItem {
  source: ShootRecord['source']
  id: string
  title: string
  shootDate: string
  paymentTiming: ShootRecord['paymentTiming']
  paymentDate: string | null
  amount: number
  /** 確定済みでまだ撮影日時になっていない撮影 */
  planned: boolean
}

/** 撮影料情報の1か月分。月は撮影料を支払う月（feeMonth） */
export interface FeeMonthStat {
  month: string
  total: number
  /** 撮影済みの分 */
  actual: number
  /** 予定の分 */
  planned: number
  items: FeeBreakdownItem[]
}

export async function loadFeeStats(now: Date = new Date()): Promise<FeeMonthStat[]> {
  const [records, upcoming] = await Promise.all([loadShootArchive(now), loadUpcomingShoots(now)])
  return buildFeeStats(records, upcoming)
}

/** 撮影料が0円の撮影は出さない。月は新しい方から */
export function buildFeeStats(records: ShootRecord[], upcoming: ShootRecord[]): FeeMonthStat[] {
  const months = new Map<string, FeeMonthStat>()
  const add = (r: ShootRecord, planned: boolean) => {
    if (r.shootFee <= 0) return
    const month = feeMonth(r)!
    let m = months.get(month)
    if (!m) months.set(month, (m = { month, total: 0, actual: 0, planned: 0, items: [] }))
    m.total += r.shootFee
    m[planned ? 'planned' : 'actual'] += r.shootFee
    m.items.push({
      source: r.source,
      id: r.id,
      title: r.eventName ?? r.title,
      shootDate: r.shootDate,
      paymentTiming: r.paymentTiming,
      paymentDate: r.paymentDate,
      amount: r.shootFee,
      planned,
    })
  }
  records.forEach((r) => add(r, false))
  upcoming.forEach((r) => add(r, true))
  for (const m of months.values()) m.items.sort((a, b) => a.shootDate.localeCompare(b.shootDate))
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month))
}

/** モデル別情報で名前を押したときの、そのモデルの撮影。撮影日の新しい順（予定は古い順） */
export interface ModelShoots {
  past: ShootRecord[]
  upcoming: ShootRecord[]
}

export async function loadModelShoots(modelId: string, now: Date = new Date()): Promise<ModelShoots> {
  const [records, upcoming] = await Promise.all([loadShootArchive(now), loadUpcomingShoots(now)])
  const mine = (r: ShootRecord) => r.modelIds.includes(modelId)
  return { past: records.filter(mine), upcoming: upcoming.filter(mine) }
}

/** 撮影会別情報で名前を押したときの、その撮影会で撮影したモデル */
export interface OrganizerModel {
  id: string
  name: string
  /** 撮影回数。その撮影会の撮影イベントの数（同じイベントの枠は1回） */
  shootCount: number
  plannedCount: number
  lastDate: string | null
}

export async function loadOrganizerModels(
  organizerId: string,
  now: Date = new Date(),
): Promise<OrganizerModel[]> {
  const [records, upcoming] = await Promise.all([loadShootArchive(now), loadUpcomingShoots(now)])
  return buildOrganizerModels(organizerId, records, upcoming)
}

export function buildOrganizerModels(
  organizerId: string,
  records: ShootRecord[],
  upcoming: ShootRecord[],
): OrganizerModel[] {
  const map = new Map<string, OrganizerModel & { events: Set<string>; planned: Set<string> }>()
  const entry = (id: string, name: string) => {
    let e = map.get(id)
    if (!e) {
      e = { id, name, shootCount: 0, plannedCount: 0, lastDate: null, events: new Set(), planned: new Set() }
      map.set(id, e)
    }
    return e
  }
  for (const r of records) {
    if (r.organizerId !== organizerId) continue
    r.modelIds.forEach((id, i) => {
      const e = entry(id, r.currentModelNames[i])
      e.events.add(r.eventKey)
      if (!e.lastDate || r.shootDate > e.lastDate) e.lastDate = r.shootDate
    })
  }
  for (const r of upcoming) {
    if (r.organizerId !== organizerId) continue
    r.modelIds.forEach((id, i) => entry(id, r.currentModelNames[i]).planned.add(r.eventKey))
  }
  return [...map.values()]
    .map(({ events, planned, ...e }) => ({ ...e, shootCount: events.size, plannedCount: planned.size }))
    .sort((a, b) => b.shootCount - a.shootCount || a.name.localeCompare(b.name, 'ja'))
}
