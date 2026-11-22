import type { Tables } from '@/types/database'

/**
 * ローカルDB（IndexedDB）の型。
 *
 * カラム名はサーバと同じ snake_case のまま持つ。camelCase に変換すると
 * 同期のたびに双方向のマッピングが必要になり、そこがバグの温床になるため。
 */

/** 同期対象のテーブル。push / pull の順序はこの配列順（FK の親から子へ） */
export const SYNC_TABLES = [
  'profiles',
  'venues',
  'organizers',
  'models',
  'model_former_names',
  'wishlist_models',
  'sessions',
  'slots',
  'slot_models',
  'shoot_history',
  'shoot_history_models',
  'shoot_history_venues',
  'notification_settings',
] as const

export type SyncTable = (typeof SYNC_TABLES)[number]

/** ローカル行 = サーバ行 + 未送信フラグ */
export type LocalRow<T extends SyncTable> = Tables<T> & {
  /** 1 = この行に未送信の変更がある。pull はこの行を上書きしない */
  _dirty: 0 | 1
}

export type LocalProfile = LocalRow<'profiles'>
export type LocalVenue = LocalRow<'venues'>
export type LocalOrganizer = LocalRow<'organizers'>
export type LocalModel = LocalRow<'models'>
export type LocalModelFormerName = LocalRow<'model_former_names'>
export type LocalWishlistModel = LocalRow<'wishlist_models'>
export type LocalSession = LocalRow<'sessions'>
export type LocalSlot = LocalRow<'slots'>
export type LocalSlotModel = LocalRow<'slot_models'>
export type LocalShootHistory = LocalRow<'shoot_history'>
export type LocalShootHistoryModel = LocalRow<'shoot_history_models'>
export type LocalShootHistoryVenue = LocalRow<'shoot_history_venues'>
export type LocalNotificationSettings = LocalRow<'notification_settings'>

/** 論理削除を持つテーブル（pull で deleted_at を見る必要があるもの） */
export const SOFT_DELETABLE: ReadonlySet<SyncTable> = new Set([
  'venues',
  'organizers',
  'models',
  'sessions',
  'slots',
  'shoot_history',
])

export type OutboxOp = 'insert' | 'update' | 'delete'

export type OutboxStatus = 'pending' | 'failed'

export interface OutboxEntry {
  /** 自動採番。これが送信順になる */
  seq?: number
  table: SyncTable
  op: OutboxOp
  row_id: string
  /** `${table}:${row_id}`。compaction のグループキー */
  row_key: string
  /** delete のときは null */
  payload: Record<string, unknown> | null
  status: OutboxStatus
  attempts: number
  last_error: string | null
  created_at: string
}

export interface MetaRow {
  key: string
  value: unknown
}

/** `_meta` のキー */
export const metaKeys = {
  /**
   * そのテーブルで取り込んだ行の最大 updated_at（ISO文字列）。差分取得のウォーターマーク。
   * サーバに行が無いあいだは 1970-01-01 のまま
   */
  lastPulledAt: (table: SyncTable) => `pull:${table}` as const,
  /**
   * そのテーブルの pull を最後に実行した端末の時刻（ISO文字列）。
   * tombstone の保持期間を過ぎたかはこちらで判定する。ウォーターマークで判定すると、
   * 行が無い・長く更新されていないテーブルが毎回「古すぎる」扱いになりローカルを消してしまう
   */
  lastPullRunAt: (table: SyncTable) => `pullRun:${table}` as const,
  /** 最後に取り込んだ sync_tombstones.id */
  lastTombstoneId: 'tombstone:lastId',
} as const
