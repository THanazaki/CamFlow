'use client'

import Link from 'next/link'
import { useId, useState } from 'react'

import { useAuth } from '@/lib/auth/useAuth'
import { changePassword, MIN_PASSWORD_LENGTH } from '@/lib/auth/session'
import { isLocalAccountId } from '@/lib/auth/test-account'

const inputClass =
  'border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-400'

/** アカウント設定。パスワードの変更と、非表示にした過去撮影の入口 */
export default function AccountSettingsPage() {
  const { user } = useAuth()
  const isLocal = isLocalAccountId(user?.id)

  return (
    <div className="max-w-xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">アカウント設定</h1>
        {user?.email && (
          <p className="text-muted mt-1 text-sm">
            サインイン中: <span className="text-foreground">{user.email}</span>
          </p>
        )}
      </header>

      <section aria-labelledby="password-heading" className="bg-surface border-border space-y-4 rounded-lg border p-5">
        <h2 id="password-heading" className="text-base font-semibold">
          パスワードの変更
        </h2>
        {isLocal ? (
          <p className="text-muted text-sm">
            テスト・デモアカウントのパスワードは変更できません。
          </p>
        ) : (
          <PasswordForm />
        )}
      </section>

      <section aria-labelledby="hidden-heading" className="bg-surface border-border space-y-3 rounded-lg border p-5">
        <h2 id="hidden-heading" className="text-base font-semibold">
          非表示にした過去撮影
        </h2>
        <p className="text-muted text-sm">
          過去撮影の詳細で「非表示」にした撮影の一覧です。非表示の撮影は検索・統計・ダッシュボードに出ません。一覧から元に戻せます。
        </p>
        <Link
          href="/archives/hidden"
          className="tap-target border-border hover:bg-navy-50 inline-block rounded-md border px-4 py-2 text-sm dark:hover:bg-white/5"
        >
          非表示の過去撮影を開く
        </Link>
      </section>
    </div>
  )
}

function PasswordForm() {
  const currentId = useId()
  const nextId = useId()
  const confirmId = useId()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setDone(false)
    if (next !== confirm) {
      setError('新しいパスワードと確認用のパスワードが一致しません')
      return
    }
    setBusy(true)
    try {
      await changePassword(current, next)
      setCurrent('')
      setNext('')
      setConfirm('')
      setDone(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300"
        >
          {error}
        </p>
      )}
      {done && (
        <p
          role="status"
          className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300"
        >
          パスワードを変更しました
        </p>
      )}

      <div>
        <label htmlFor={currentId} className="text-sm font-medium">
          現在のパスワード
        </label>
        <input
          id={currentId}
          type="password"
          required
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor={nextId} className="text-sm font-medium">
          新しいパスワード
        </label>
        <input
          id={nextId}
          type="password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          className={inputClass}
        />
        <p className="text-muted mt-1 text-xs">{MIN_PASSWORD_LENGTH}文字以上</p>
      </div>
      <div>
        <label htmlFor={confirmId} className="text-sm font-medium">
          新しいパスワード（確認）
        </label>
        <input
          id={confirmId}
          type="password"
          required
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className={inputClass}
        />
      </div>

      <button
        type="submit"
        disabled={busy}
        className="tap-target bg-navy-900 hover:bg-navy-800 rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {busy ? '変更中…' : 'パスワードを変更'}
      </button>
    </form>
  )
}
