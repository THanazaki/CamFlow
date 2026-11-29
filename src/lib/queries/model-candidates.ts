import {
  findModelsByName,
  hasAffiliation,
  isSameEvent,
  modelChoiceKey,
  pickCurrentModel,
  slotModelLinks,
  toCurrentLinks,
  type CurrentLink,
  type EventOrganizerRow,
} from '@/lib/actions/shoots'
import { db } from '@/lib/db'
import type { LocalModel } from '@/lib/db/types'
import { readModelAccounts, type ModelAccountEntry } from '@/lib/model-accounts'
import { collectModelNames } from '@/lib/shoot-category'

import { loadShootArchive, loadUpcomingShoots, type ShootRecord } from './archives'

/**
 * 入力したモデル名と同名のモデルがいるときの選択画面に出す情報。
 * 同名の別人を見分けられるように、所属・アカウント・撮影日などを持つ。
 */
export interface ModelCandidate {
  id: string
  name: string
  nameKana: string | null
  /** 別名義 */
  formerNames: string[]
  /** メイン → それ以外の順。無ければ空 */
  affiliations: string[]
  accounts: ModelAccountEntry[]
  /** 直近の撮影。撮影実績が無ければ null */
  lastShoot: { date: string; eventName: string | null } | null
  /** 撮影回数。同じ撮影イベントの枠は1回と数える */
  shootCount: number
  /** 次の撮影予定日。無ければ null */
  nextShootDate: string | null
  /** 登録日（YYYY-MM-DD） */
  registeredDate: string
  /** 入力した撮影会名が所属にある */
  matchesEvent: boolean
  /** 編集中の撮影で、この名前が今紐づいているモデル */
  isCurrent: boolean
  /** このモデルを選んで保存すると、撮影会名が所属に追加される */
  addsAffiliation: boolean
}

/** 選択画面の1回分（モデル名1つ） */
export interface ModelPrompt {
  /** `modelChoices` のキー */
  key: string
  /** 入力したモデル名 */
  inputName: string
  /** 撮影会名。未入力なら空 */
  eventName: string
  candidates: ModelCandidate[]
}

/** 編集・確定する元の撮影 */
export interface CurrentShoot {
  event: EventOrganizerRow
  /** 紐づくモデルと当時の名義 */
  links: CurrentLink[]
}

/** 予約・確定済みの撮影イベントの、今のモデル（最初の枠）。sessionId が空なら undefined */
export async function currentShootOfSession(sessionId: string, slotId?: string): Promise<CurrentShoot | undefined> {
  const session = sessionId ? await db.sessions.get(sessionId) : undefined
  if (!session) return undefined
  const slot = slotId
    ? await db.slots.get(slotId)
    : (await db.slots.where('session_id').equals(sessionId).toArray())
        .filter((s) => !s.deleted_at)
        .sort((a, b) => a.slot_no - b.slot_no)[0]
  return { event: session, links: slot ? await slotModelLinks(slot.id) : [] }
}

/** 撮影情報検索の1件（枠 or 過去撮影）の、今のモデル */
export async function currentShootOfRecord(
  source: 'slot' | 'history',
  id: string,
): Promise<CurrentShoot | undefined> {
  if (source === 'slot') {
    const slot = await db.slots.get(id)
    return slot ? currentShootOfSession(slot.session_id, slot.id) : undefined
  }
  const history = await db.shoot_history.get(id)
  if (!history) return undefined
  const links = await db.shoot_history_models.where('shoot_history_id').equals(id).toArray()
  return { event: history, links: await toCurrentLinks(links) }
}

/**
 * 登録の前に選択画面を出すモデル名を、入力順に返す。同名（別名義を含む）のモデルがいる名前は、
 * 撮影会名や所属に関係なく毎回対象になる。
 *
 * ただし編集・確定（current あり）で、撮影会名を変えず、今のモデルと同じ名前（当時の名義を含む）のままなら、
 * 新しく登録するのではないので対象にしない。
 * askUnchanged（撮影が終わった記録の編集）では、そのモデルも対象にする（紐づけ先を選び直せるように）。
 */
export async function findModelPrompts(
  input: { modelName: string; extraModelNames?: string[]; eventName: string },
  current?: CurrentShoot,
  { askUnchanged = false, now = new Date() }: { askUnchanged?: boolean; now?: Date } = {},
): Promise<ModelPrompt[]> {
  const eventName = input.eventName.trim()
  const keepCurrent = current ? isSameEvent(input.eventName.trim(), current.event) : false
  const targets: PromptTarget[] = []
  for (const name of collectModelNames(input.modelName, input.extraModelNames)) {
    const models = await findModelsByName(name, current?.links)
    if (models.length === 0) continue
    const currentId = current ? pickCurrentModel(name, models, current.links)?.id : undefined
    if (keepCurrent && currentId && !askUnchanged) continue
    // 撮影会名を変えずに今のモデルを選び直しても、所属は変えない
    targets.push({ name, models, currentId, keptId: keepCurrent ? currentId : undefined })
  }
  return buildPrompts(targets, eventName, now)
}

interface PromptTarget {
  name: string
  models: LocalModel[]
  /** 編集中の撮影で、この名前が今紐づいているモデル */
  currentId?: string
  /** 選んでも所属を変えないモデル */
  keptId?: string
}

/**
 * 撮影希望モデル登録の選択画面。撮影希望は撮影会名とモデルの所属を結びつけないので、名前だけで探す。
 * 編集で今のモデルと同じ名前のままなら出さない。
 */
export async function findWishModelPrompt(
  modelName: string,
  currentModelId?: string,
  now: Date = new Date(),
): Promise<ModelPrompt | null> {
  const name = modelName.trim()
  if (!name) return null
  const models = await findModelsByName(name)
  if (models.length === 0 || models.some((m) => m.id === currentModelId)) return null
  const [prompt] = await buildPrompts([{ name, models }], '', now)
  return prompt
}

async function buildPrompts(
  targets: PromptTarget[],
  eventName: string,
  now: Date,
): Promise<ModelPrompt[]> {
  if (targets.length === 0) return []
  const [past, upcoming, formerNames] = await Promise.all([
    // どちらも2系統を合わせた撮影の一覧（非表示の撮影は含まない）。past は新しい順、upcoming は古い順
    loadShootArchive(now),
    loadUpcomingShoots(now),
    db.model_former_names.toArray(),
  ])
  const shootsOf = (records: ShootRecord[], id: string) => records.filter((r) => r.modelIds.includes(id))

  const toCandidate = (m: LocalModel, { currentId, keptId }: PromptTarget): ModelCandidate => {
    const shot = shootsOf(past, m.id)
    return {
      id: m.id,
      name: m.name,
      nameKana: m.name_kana ?? null,
      formerNames: formerNames.filter((f) => f.model_id === m.id).map((f) => f.name),
      affiliations: [m.affiliation, ...(m.sub_affiliations ?? [])].filter((a): a is string => Boolean(a)),
      accounts: readModelAccounts(m),
      lastShoot: shot[0] ? { date: shot[0].shootDate, eventName: shot[0].eventName } : null,
      shootCount: new Set(shot.map((r) => r.eventKey)).size,
      nextShootDate: shootsOf(upcoming, m.id)[0]?.shootDate ?? null,
      // 自動で作った直後のローカル行にも created_at はある
      registeredDate: m.created_at.slice(0, 10),
      matchesEvent: eventName !== '' && hasAffiliation(m, eventName),
      isCurrent: m.id === currentId,
      addsAffiliation: eventName !== '' && m.id !== keptId && !hasAffiliation(m, eventName),
    }
  }

  return targets.map((target) => ({
    key: modelChoiceKey(target.name),
    inputName: target.name,
    eventName,
    // 今のモデル、撮影会名が所属にあるモデル、最近撮影したモデルの順
    candidates: target.models.map((m) => toCandidate(m, target)).sort(
      (a, b) =>
        Number(b.isCurrent) - Number(a.isCurrent) ||
        Number(b.matchesEvent) - Number(a.matchesEvent) ||
        (b.lastShoot?.date ?? '').localeCompare(a.lastShoot?.date ?? '') ||
        a.registeredDate.localeCompare(b.registeredDate),
    ),
  }))
}
