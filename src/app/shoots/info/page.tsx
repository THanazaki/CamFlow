'use client'

import { useLiveQuery } from 'dexie-react-hooks'
import Link from 'next/link'
import { useEffect, useId, useState } from 'react'

import { ShootOptionsFields } from '@/components/forms/ShootOptionsFields'
import { ModelAccounts } from '@/components/ModelAccount'
import { StorageUrlsField } from '@/components/forms/StorageUrlsField'
import {
  cancelConfirmedShoot,
  markFeePaid,
  saveShootOptions,
  saveStorageUrls,
  type ShootOptionsInput,
} from '@/lib/actions/shoots'
import { saveReturnAlertSettings } from '@/lib/actions/notifications'
import { googleMapsPinUrl } from '@/lib/notifications/return-alert'
import { feePaymentTimingLabel } from '@/lib/fee-payment'
import { placeCategoryLabel } from '@/lib/place-category'
import { shootRecordHref } from '@/lib/queries/archives'
import { loadConfirmedShoots, type ConfirmedShoot } from '@/lib/queries/shoots'
import { MAX_STORAGE_URLS, normalizeStorageUrls } from '@/lib/storage-urls'

/** 欄が1つも無いと入力できないので、空なら空欄を1つ出す */
function toRows(urls: string[]): string[] {
  return urls.length > 0 ? urls : ['']
}

/**
 * 確定撮影情報。
 * 「確定撮影情報入力」で登録した内容を一覧し、撮影後に保存先ストレージURLを登録する。
 */
export default function ShootInfoPage() {
  // 開いたままでも撮影の開始・終了を反映するよう、1分ごとに読み直す
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 60_000)
    return () => clearInterval(id)
  }, [])

  const shoots = useLiveQuery(() => loadConfirmedShoots(), [tick], null)

  const [tab, setTab] = useState<'before' | 'after'>('before')

  // 撮影前: まだ終わっていない撮影（撮影中を含む）を撮影日が近い順に。
  // 撮影後: 終わった撮影を新しい順に（読み込み時の並びのまま）
  const before = (shoots ?? [])
    .filter((s) => !s.finished)
    .sort((a, b) => `${a.shootDate} ${a.startTime}`.localeCompare(`${b.shootDate} ${b.startTime}`))
  // 保存先を登録した撮影は過去撮影として扱い、ここには出さない（過去撮影一覧・撮影情報検索で見る）
  const after = (shoots ?? []).filter((s) => s.finished && !s.registered)
  const pending = after.length
  const visible = tab === 'before' ? before : after

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">確定撮影情報</h1>
          <p className="text-muted mt-1 text-sm">
            確定した撮影の内容です。「撮影前」「撮影後」のタブで切り替えます。「編集」で日時・場所・モデル・オプションなどを修正できます。撮影後は「撮影後」タブから保存先ストレージURLを登録してください。保存先を登録した撮影は過去撮影として扱い、この画面から消えます。
          </p>
        </div>
        <Link
          href="/shoots/confirm"
          className="tap-target bg-navy-900 hover:bg-navy-800 shrink-0 rounded-md px-4 py-2 text-sm font-medium text-white"
        >
          撮影を確定する
        </Link>
      </header>

      {tab === 'after' && pending > 0 && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">
          撮影済みで保存先が未登録のものが {pending} 件あります
        </p>
      )}

      {shoots === null ? (
        <p className="text-muted text-sm">読み込み中…</p>
      ) : shoots.length === 0 ? (
        <div className="border-border text-muted rounded-lg border border-dashed p-8 text-center text-sm">
          <p className="text-foreground font-medium">確定した撮影がまだありません</p>
          <p className="mt-1">「撮影を確定する」から登録してください。</p>
        </div>
      ) : (
        <>
          <div role="tablist" aria-label="撮影の時期" className="border-border flex gap-1 border-b">
            {(
              [
                ['before', '撮影前', before.length],
                ['after', '撮影後', after.length],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`tap-target -mb-px border-b-2 px-4 py-2 text-sm font-medium whitespace-nowrap ${
                  tab === key
                    ? 'border-navy-700 text-foreground dark:border-navy-100'
                    : 'text-muted hover:text-foreground border-transparent'
                }`}
              >
                {label}
                <span className="text-muted ml-1.5 text-xs tabular-nums">{count}</span>
              </button>
            ))}
          </div>

          {visible.length === 0 ? (
            <div className="border-border text-muted rounded-lg border border-dashed p-8 text-center text-sm">
              {tab === 'before' ? '撮影前の撮影はありません' : '撮影後の撮影はまだありません'}
            </div>
          ) : (
            <ul className="space-y-4">
              {visible.map((shoot) => (
                <ShootCard key={shoot.slotId} shoot={shoot} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

function ShootCard({ shoot }: { shoot: ConfirmedShoot }) {
  const [urls, setUrls] = useState<string[]>(() => toRows(shoot.storageUrls))
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [paying, setPaying] = useState(false)

  // 空欄を増やしただけでは保存するものが変わらない
  const dirty =
    JSON.stringify(urls.map((u) => u.trim()).filter(Boolean)) !== JSON.stringify(shoot.storageUrls)

  const onSave = async () => {
    setSaving(true)
    setError(null)
    try {
      await saveStorageUrls(shoot.slotId, urls)
      setUrls(toRows(normalizeStorageUrls(urls)))
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const onPaid = async () => {
    if (!confirm('撮影料を支払い済みにします。よろしいですか？')) return
    setPaying(true)
    setError(null)
    try {
      await markFeePaid(shoot.slotId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPaying(false)
    }
  }
  // 支払方法が当日・事前のときだけ押せる（料金リマインドに出ているもの）
  const payable = shoot.paymentTiming === 'on_the_day' || shoot.paymentTiming === 'in_advance'

  return (
    <li className="bg-surface border-border rounded-lg border">
      <div className="border-border border-b px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-medium">{shoot.title}</h2>
            {shoot.concept && shoot.concept !== shoot.title && (
              <p className="text-muted mt-0.5 truncate text-xs">{shoot.concept}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <StatusBadge shoot={shoot} />
            <Link
              href={`${shootRecordHref('edit', { source: 'slot', id: shoot.slotId })}&from=info`}
              aria-label={`${shoot.title} を編集`}
              className="tap-target border-border hover:bg-navy-50 rounded-md border px-3 py-1 text-xs whitespace-nowrap dark:hover:bg-white/5"
            >
              編集
            </Link>
            {/* 撮影が終わった撮影は中止にできない */}
            {!shoot.finished && (
              <button
                type="button"
                onClick={() => setCancelOpen(true)}
                aria-label={`${shoot.title} を撮影中止にする`}
                className="tap-target rounded-md border border-red-300 px-3 py-1 text-xs whitespace-nowrap text-red-700 hover:bg-red-50 dark:border-red-500/40 dark:text-red-400 dark:hover:bg-red-500/10"
              >
                撮影中止
              </button>
            )}
          </div>
        </div>

        <dl className="text-muted mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
          <Row label="撮影日">
            <span className="tabular-nums">
              {shoot.shootDate} {shoot.startTime}〜{shoot.endTime}
            </span>
          </Row>
          {shoot.meetingTime && (
            <Row label="集合時刻">
              <span className="tabular-nums">{shoot.meetingTime}</span>
            </Row>
          )}
          {shoot.paymentTiming && (
            <Row label="支払方法">
              {feePaymentTimingLabel(shoot.paymentTiming)}
              {shoot.paymentDate && (
                <span className="tabular-nums">（支払日 {shoot.paymentDate}）</span>
              )}
              {payable && (
                <button
                  type="button"
                  onClick={onPaid}
                  disabled={paying}
                  aria-label={`${shoot.title} の撮影料を支払い済みにする`}
                  className="tap-target ml-2 rounded-md border border-emerald-400 px-2.5 py-0.5 text-xs whitespace-nowrap text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 dark:border-emerald-500/50 dark:text-emerald-400 dark:hover:bg-emerald-500/10"
                >
                  {paying ? '登録中…' : '料金支払い済み'}
                </button>
              )}
            </Row>
          )}
          <Row label="場所区分">
            {shoot.placeCategory ? placeCategoryLabel(shoot.placeCategory) : '—'}
          </Row>
          <Row label="場所">{shoot.venueName ?? '—'}</Row>
          {shoot.meetingPoint && <Row label="集合場所">{shoot.meetingPoint}</Row>}
          <Row label="モデル">
            {shoot.models.length === 0 ? (
              '—'
            ) : (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {shoot.models.map((m) => (
                  <span key={m.name} className="flex items-center gap-1.5">
                    <span>{m.name}</span>
                    <ModelAccounts accounts={m.accounts} />
                  </span>
                ))}
              </span>
            )}
          </Row>
        </dl>
        {shoot.memo && (
          <p className="text-muted mt-2 text-sm whitespace-pre-wrap">
            <span className="mr-2 text-xs">メモ</span>
            <span className="text-foreground">{shoot.memo}</span>
          </p>
        )}
      </div>

      <ShootOptionsEditor shoot={shoot} />

      {!shoot.finished && <ReturnAlertEditor shoot={shoot} />}

      {cancelOpen && !shoot.finished && <CancelShootDialog shoot={shoot} onClose={() => setCancelOpen(false)} />}

      <div className="px-5 py-4">
        <StorageUrlsField
          label="保存先ストレージURL"
          hint={
            shoot.finished
              ? `最大${MAX_STORAGE_URLS}個`
              : '撮影が終わると登録できます'
          }
          urls={urls}
          onChange={setUrls}
          disabled={!shoot.finished}
        />

        {error && (
          <p className="mt-2 text-xs text-red-700 dark:text-red-400">{error}</p>
        )}

        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={onSave}
            disabled={saving || !dirty || !shoot.finished}
            className="bg-navy-900 hover:bg-navy-800 rounded-md px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
          >
            {saving ? '保存中…' : '保存先を登録'}
          </button>
          {saved && <span className="text-xs text-emerald-700 dark:text-emerald-400">保存しました</span>}
          {!saved && !dirty && shoot.registered && (
            <span className="text-muted text-xs">登録済み</span>
          )}
        </div>
      </div>
    </li>
  )
}

/** 撮影料は未入力を0で持つので、入力欄では空欄に戻す */
function toOptionsInput(shoot: ConfirmedShoot): ShootOptionsInput {
  return {
    shootFee: shoot.shootFee > 0 ? String(shoot.shootFee) : '',
    costumeOptions: shoot.costumeOptions ?? '',
    shootingMethodOptions: shoot.shootingMethodOptions ?? '',
  }
}

function ShootOptionsEditor({ shoot }: { shoot: ConfirmedShoot }) {
  const [values, setValues] = useState<ShootOptionsInput>(() => toOptionsInput(shoot))
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const current = toOptionsInput(shoot)
  const dirty = (Object.keys(current) as (keyof ShootOptionsInput)[]).some(
    (key) => values[key].trim() !== current[key],
  )

  const onChange = <K extends keyof ShootOptionsInput>(key: K, value: ShootOptionsInput[K]) => {
    setValues((v) => ({ ...v, [key]: value }))
    setSaved(false)
  }

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await saveShootOptions(shoot.slotId, values)
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="border-border space-y-4 border-b px-5 py-4">
      <ShootOptionsFields values={values} onChange={onChange} />

      {error && <p className="text-xs text-red-700 dark:text-red-400">{error}</p>}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving || !dirty}
          className="bg-navy-900 hover:bg-navy-800 rounded-md px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
        >
          {saving ? '保存中…' : '撮影料とオプションを保存'}
        </button>
        {saved && !dirty && (
          <span className="text-xs text-emerald-700 dark:text-emerald-400">保存しました</span>
        )}
      </div>
    </form>
  )
}

/**
 * 撮影中止の確認。OK で確定撮影情報から削除する。
 * モデルや撮影会などの入力内容はマスタに残る。
 */
function CancelShootDialog({ shoot, onClose }: { shoot: ConfirmedShoot; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const titleId = useId()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const onOk = async () => {
    setBusy(true)
    setError(null)
    try {
      // 成功するとカードごと一覧から消えるので、閉じる処理は要らない
      await cancelConfirmedShoot(shoot.slotId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={() => !busy && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="bg-surface border-border w-full max-w-sm rounded-lg border p-5 shadow-lg"
      >
        <h2 id={titleId} className="text-base font-semibold">
          この撮影を中止しますか？
        </h2>
        <p className="mt-2 text-sm">
          <span className="font-medium">{shoot.title}</span>
          <span className="text-muted ml-2 tabular-nums">
            {shoot.shootDate} {shoot.startTime}〜{shoot.endTime}
          </span>
        </p>
        <p className="text-muted mt-2 text-xs">
          OK を押すと、この撮影を確定撮影情報から削除します。入力したモデルや撮影会の情報はマスタに残ります。
        </p>

        {error && <p className="mt-2 text-xs text-red-700 dark:text-red-400">{error}</p>}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="border-border hover:bg-navy-50 rounded-md border px-4 py-1.5 text-sm disabled:opacity-50 dark:hover:bg-white/5"
          >
            戻る
          </button>
          <button
            type="button"
            onClick={onOk}
            disabled={busy}
            autoFocus
            className="rounded-md bg-red-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
          >
            {busy ? '削除中…' : 'OK'}
          </button>
        </div>
      </div>
    </div>
  )
}

function StatusBadge({ shoot }: { shoot: ConfirmedShoot }) {
  if (shoot.registered) {
    return (
      <span className="shrink-0 rounded-md bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
        データ登録済み
      </span>
    )
  }
  if (shoot.finished) {
    return (
      <span className="shrink-0 rounded-md bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
        データ未登録
      </span>
    )
  }
  return (
    <span className="bg-navy-100 text-navy-700 dark:text-navy-100 shrink-0 rounded-md px-2.5 py-1 text-xs font-medium dark:bg-white/10">
      {shoot.past ? '撮影中' : '撮影前'}
    </span>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="flex gap-2">
      <dt className="shrink-0 text-xs">{label}</dt>
      <dd className="text-foreground min-w-0">{children}</dd>
    </span>
  )
}


/**
 * 戻り限界アラートの予約ごとの設定。
 * 「自動」は、屋外・広い施設のスタジオなら ON、通常の屋内スタジオなら OFF（通知設定の説明を参照）。
 * 集合場所の座標は、撮影開始時の現在地を取れなかったときの基準地点になる。
 */
function ReturnAlertEditor({ shoot }: { shoot: ConfirmedShoot }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const value = shoot.returnAlertOverride === null ? 'auto' : shoot.returnAlertOverride ? 'on' : 'off'

  const run = async (task: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await task()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const setOverride = (v: string) =>
    run(() => saveReturnAlertSettings(shoot.sessionId, { override: v === 'auto' ? null : v === 'on' }))

  const setHere = () =>
    run(async () => {
      const here = await new Promise<{ lat: number; lng: number }>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(
          (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
          () => reject(new Error('現在地を取得できませんでした。位置情報の許可を確認してください')),
          { enableHighAccuracy: true, timeout: 15_000 },
        ),
      )
      await saveReturnAlertSettings(shoot.sessionId, { override: shoot.returnAlertOverride, coords: here })
    })

  return (
    <div className="border-border border-t px-5 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2">
          <span className="text-muted text-xs">戻り限界アラート</span>
          <select
            value={value}
            disabled={busy}
            onChange={(e) => setOverride(e.target.value)}
            className="border-border bg-background rounded-md border px-2 py-1 text-sm"
          >
            <option value="auto">自動</option>
            <option value="on">常に ON</option>
            <option value="off">常に OFF</option>
          </select>
        </label>
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-muted text-xs">集合場所の座標</span>
          {shoot.meetingCoords ? (
            <>
              <a
                href={googleMapsPinUrl(shoot.meetingCoords)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-navy-600 dark:text-navy-200 text-xs underline underline-offset-2"
              >
                地図で見る
              </a>
              <button
                type="button"
                disabled={busy}
                onClick={() => run(() => saveReturnAlertSettings(shoot.sessionId, { override: shoot.returnAlertOverride, coords: null }))}
                className="text-muted text-xs underline underline-offset-2"
              >
                消す
              </button>
            </>
          ) : (
            <span className="text-muted text-xs">未設定</span>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={setHere}
            className="border-border hover:bg-navy-50 rounded-md border px-2.5 py-0.5 text-xs whitespace-nowrap dark:hover:bg-white/5"
          >
            今いる場所を集合場所にする
          </button>
        </span>
      </div>
      {error && <p className="mt-1 text-xs text-red-700 dark:text-red-400">{error}</p>}
    </div>
  )
}
