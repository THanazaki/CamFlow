'use client'

import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useId, useState } from 'react'

import { saveNotificationSettings } from '@/lib/actions/notifications'
import { getActiveUserId } from '@/lib/auth/session'
import {
  disablePush,
  enablePush,
  isSubscribed,
  notificationPermission,
  pushSupport,
  sendTestNotification,
  supportMessage,
  type PermissionState,
} from '@/lib/notifications/client'
import {
  DURING_TIMINGS,
  PRE_SHOOT_TIMINGS,
  type DuringTiming,
  type NotificationSettingsValues,
  type PreShootTiming,
} from '@/lib/notifications/settings'
import { loadNotificationSettings } from '@/lib/queries/notifications'

const inputClass =
  'border-border bg-background w-24 rounded-md border px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-400 disabled:opacity-50'

const PERMISSION_LABEL: Record<PermissionState, string> = {
  granted: '許可されています',
  denied: 'ブロックされています（端末・ブラウザの設定で許可してください）',
  default: 'まだ許可していません',
  unsupported: 'この端末では使えません',
}

/** 通知設定。全体 / 撮影前 / 撮影中（残り時間）/ GPS 連携（戻り限界アラート）の4ブロック */
export default function NotificationSettingsPage() {
  const loaded = useLiveQuery(() => loadNotificationSettings(), [], null)
  if (!loaded) return <p className="text-muted text-sm">読み込み中…</p>
  // 保存後に同期で値が変わっても、入力中の内容は上書きしない。初回の読み込みだけを初期値にする
  return <SettingsForm initial={loaded.values} />
}

function SettingsForm({ initial }: { initial: NotificationSettingsValues }) {
  const [draft, setDraft] = useState<NotificationSettingsValues>(initial)
  const [permission, setPermission] = useState<PermissionState>('unsupported')
  const [subscribed, setSubscribed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [support] = useState(() => pushSupport())

  const refreshDevice = async () => {
    setPermission(notificationPermission())
    setSubscribed(await isSubscribed())
  }
  useEffect(() => {
    // 端末の許可状態はブラウザ側にあるので、開いたときに読み直す
    let alive = true
    void isSubscribed().then((on) => {
      if (!alive) return
      setPermission(notificationPermission())
      setSubscribed(on)
    })
    return () => {
      alive = false
    }
  }, [])

  const set = <K extends keyof NotificationSettingsValues>(key: K, value: NotificationSettingsValues[K]) =>
    setDraft((d) => ({ ...d, [key]: value }))

  const toggleIn = <T extends string>(list: T[], key: T): T[] =>
    list.includes(key) ? list.filter((k) => k !== key) : [...list, key]

  const save = async (values: NotificationSettingsValues) => {
    const userId = await getActiveUserId()
    if (!userId) throw new Error('サインインしていません')
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || values.timezone
    await saveNotificationSettings(userId, { ...values, timezone })
  }

  const run = async (task: () => Promise<string | void>) => {
    setBusy(true)
    setMessage(null)
    try {
      const text = await task()
      if (text) setMessage({ kind: 'ok', text })
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
      await refreshDevice()
    }
  }

  /** マスタースイッチ。ON にするときは端末の許可を取ってから保存する */
  const toggleMaster = (on: boolean) =>
    run(async () => {
      if (on) {
        const mode = await enablePush()
        const next = { ...draft, master_enabled: true }
        setDraft(next)
        await save(next)
        return mode === 'server'
          ? '通知を有効にしました'
          : '通知を有効にしました（このアカウントはサーバから配信されないため、端末だけの通知です）'
      }
      await disablePush()
      const next = { ...draft, master_enabled: false }
      setDraft(next)
      await save(next)
      return '通知を無効にしました'
    })

  const saveAll = () =>
    run(async () => {
      await save(draft)
      return '通知設定を保存しました'
    })

  /** GPS を ON にしたときに位置情報の許可を先に取る（あとで撮影中に突然聞かれないように） */
  const toggleGps = (on: boolean) =>
    run(async () => {
      if (on) {
        if (!('geolocation' in navigator)) throw new Error('この端末は位置情報に対応していません')
        await new Promise<void>((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(
            () => resolve(),
            () => reject(new Error('位置情報が許可されませんでした。端末（ブラウザ）の設定で許可してください')),
            { timeout: 15_000 },
          ),
        )
      }
      set('gps_return_alert', on)
    })

  const sub = !draft.master_enabled
  const idPrefix = useId()

  return (
    <div className="max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">通知設定</h1>
        <p className="text-muted mt-1 text-sm">
          撮影の前と撮影中に、プッシュ通知でお知らせします。通知は端末ごとに許可が必要です。
        </p>
      </header>

      {message && (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-md border px-3 py-2 text-sm ${
            message.kind === 'error'
              ? 'border-red-300 bg-red-50 text-red-800 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300'
              : 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300'
          }`}
        >
          {message.text}
        </p>
      )}

      {/* 1. 全体 */}
      <Block title="全体の通知設定">
        <Toggle
          id={`${idPrefix}-master`}
          label="プッシュ通知を使う"
          hint="オフにすると、下のすべての通知が止まります"
          checked={draft.master_enabled}
          disabled={busy || !support.ok}
          onChange={toggleMaster}
        />
        {!support.ok && <p className="text-xs text-amber-700 dark:text-amber-300">{supportMessage(support.reason)}</p>}
        <dl className="text-sm">
          <div className="flex gap-3">
            <dt className="text-muted w-28 shrink-0 text-xs leading-5">この端末の許可</dt>
            <dd>{PERMISSION_LABEL[permission]}</dd>
          </div>
          <div className="mt-1 flex gap-3">
            <dt className="text-muted w-28 shrink-0 text-xs leading-5">サーバへの登録</dt>
            <dd>{subscribed ? 'この端末を登録済み' : '未登録'}</dd>
          </div>
        </dl>
        <button
          type="button"
          disabled={busy || permission !== 'granted'}
          onClick={() => run(async () => (await sendTestNotification()).message)}
          className="tap-target border-border hover:bg-navy-50 rounded-md border px-4 py-2 text-sm disabled:opacity-50 dark:hover:bg-white/5"
        >
          テスト通知を送る
        </button>
      </Block>

      {/* 2. 撮影前 */}
      <Block title="撮影前通知" disabled={sub}>
        <Toggle
          id={`${idPrefix}-pre`}
          label="撮影前通知を使う"
          checked={draft.pre_shoot_enabled}
          disabled={sub}
          onChange={(on) => set('pre_shoot_enabled', on)}
        />
        <fieldset disabled={sub || !draft.pre_shoot_enabled} className="space-y-1 disabled:opacity-50">
          <legend className="text-muted text-xs">通知するタイミング（複数選べます）</legend>
          {PRE_SHOOT_TIMINGS.map((t) => (
            <Check
              key={t.key}
              label={t.label}
              checked={draft.pre_shoot_timings.includes(t.key)}
              onChange={() => set('pre_shoot_timings', toggleIn<PreShootTiming>(draft.pre_shoot_timings, t.key))}
            />
          ))}
          {draft.pre_shoot_timings.includes('day_before') && (
            <label className="mt-2 flex items-center gap-2 pl-6 text-sm">
              前日の通知時刻
              <input
                type="time"
                value={draft.day_before_time}
                onChange={(e) => set('day_before_time', e.target.value)}
                className={inputClass}
              />
            </label>
          )}
        </fieldset>
      </Block>

      {/* 3. 撮影中 */}
      <Block title="撮影中通知（残り時間）" disabled={sub}>
        <Toggle
          id={`${idPrefix}-during`}
          label="撮影中通知を使う"
          checked={draft.during_enabled}
          disabled={sub}
          onChange={(on) => set('during_enabled', on)}
        />
        <fieldset disabled={sub || !draft.during_enabled} className="space-y-1 disabled:opacity-50">
          <legend className="text-muted text-xs">通知するタイミング（複数選べます）</legend>
          {DURING_TIMINGS.map((t) => (
            <Check
              key={t.key}
              label={t.label}
              checked={draft.during_timings.includes(t.key)}
              onChange={() => set('during_timings', toggleIn<DuringTiming>(draft.during_timings, t.key))}
            />
          ))}
        </fieldset>
        <p className="text-muted text-xs">
          「撮影時間の半分が経過」は、撮影枠の長さに合わせて通知します（60分の枠なら30分後）。開始・終了時刻を変えても、そのとき登録されている時刻で通知します。
        </p>
      </Block>

      {/* 4. GPS */}
      <Block title="GPS 連携通知（戻り限界アラート）" disabled={sub}>
        <Toggle
          id={`${idPrefix}-gps`}
          label="戻り限界アラートを使う"
          hint="撮影中に基準地点から離れたとき、終了までに戻れるうちに知らせます"
          checked={draft.gps_return_alert}
          disabled={sub || busy}
          onChange={toggleGps}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            目標帰着バッファ（分）
            <input
              type="number"
              min={0}
              max={120}
              disabled={sub || !draft.gps_return_alert}
              value={draft.return_buffer_minutes}
              onChange={(e) => set('return_buffer_minutes', Number(e.target.value))}
              className={`${inputClass} mt-1 block`}
            />
            <span className="text-muted mt-1 block text-xs">終了の何分前に基準地点へ戻りたいか（初期値 5）</span>
          </label>
          <label className="block text-sm">
            徒歩ペースの目安（m/分）
            <input
              type="number"
              min={10}
              max={300}
              disabled={sub || !draft.gps_return_alert}
              value={draft.walking_speed_m_per_min}
              onChange={(e) => set('walking_speed_m_per_min', Number(e.target.value))}
              className={`${inputClass} mt-1 block`}
            />
            <span className="text-muted mt-1 block text-xs">初期値 80（時速 約4.8km）</span>
          </label>
        </div>
        <div className="bg-navy-50 text-muted rounded-md p-3 text-xs leading-relaxed dark:bg-white/5">
          <p>
            通常の屋内スタジオは自動で OFF、屋外ロケと、広い施設のフラグを付けたスタジオ（スタジオマスタで設定）は自動で ON になります。予約ごとに個別に ON / OFF へ上書きもできます。
          </p>
          <p className="mt-1">
            ブラウザはバックグラウンドで位置情報を取れないため、撮影中にアプリを開いている間（画面表示中）に現在地を確認します。基準地点は撮影開始時の現在地で、取れないときは予約の集合場所の座標を使います。
          </p>
        </div>
      </Block>

      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={saveAll}
          className="tap-target bg-navy-900 hover:bg-navy-800 rounded-md px-5 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {busy ? '処理中…' : '設定を保存'}
        </button>
        <p className="text-muted text-xs">スイッチ（全体の通知）は押した時点で保存されます。</p>
      </div>
    </div>
  )
}

function Block({
  title,
  disabled = false,
  children,
}: {
  title: string
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <section
      className={`bg-surface border-border space-y-3 rounded-lg border p-5 ${disabled ? 'opacity-60' : ''}`}
    >
      <h2 className="text-base font-semibold">{title}</h2>
      {disabled && <p className="text-muted text-xs">全体の通知がオフのため、設定できません。</p>}
      {children}
    </section>
  )
}

function Toggle({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string
  label: string
  hint?: string
  checked: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <label htmlFor={id} className="min-w-0 text-sm">
        <span className="font-medium">{label}</span>
        {hint && <span className="text-muted block text-xs">{hint}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
          checked ? 'bg-navy-600' : 'bg-navy-200 dark:bg-white/20'
        }`}
      >
        <span
          className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${
            checked ? 'left-[22px]' : 'left-0.5'
          }`}
        />
      </button>
    </div>
  )
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="tap-target flex items-center gap-2 py-1 text-sm">
      <input type="checkbox" checked={checked} onChange={onChange} className="size-4" />
      {label}
    </label>
  )
}
