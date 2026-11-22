'use client'

import { useEffect, useId, useState } from 'react'

import { reauthenticate } from '@/lib/auth/session'

const inputClass =
  'border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-400'

/**
 * 再ログインの確認。いまサインインしているアカウントのパスワードを入れてもらう。
 * 合っていれば onConfirmed を呼ぶ。キャンセル・Esc・外側のクリックなら onCancel。
 * サインアウトはしないので、手元のデータや未送信の変更は消えない。
 */
export function ReauthDialog({
  title,
  description,
  confirmLabel = '確認する',
  onConfirmed,
  onCancel,
}: {
  title: string
  description?: string
  confirmLabel?: string
  /** 例外を投げるとダイアログにエラーとして出す */
  onConfirmed: () => Promise<void>
  onCancel: () => void
}) {
  const titleId = useId()
  const passwordId = useId()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel, busy])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await reauthenticate(password)
      await onConfirmed()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={() => !busy && onCancel()}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        className="bg-surface border-border w-full max-w-sm rounded-lg border p-5 shadow-lg"
      >
        <h2 id={titleId} className="text-base font-semibold">
          {title}
        </h2>
        {description && <p className="text-muted mt-2 text-xs">{description}</p>}

        {error && (
          <p
            role="alert"
            className="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300"
          >
            {error}
          </p>
        )}

        <label htmlFor={passwordId} className="mt-3 block text-sm font-medium">
          パスワード
        </label>
        <input
          id={passwordId}
          type="password"
          required
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={inputClass}
        />

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="border-border hover:bg-navy-50 rounded-md border px-4 py-1.5 text-sm disabled:opacity-50 dark:hover:bg-white/5"
          >
            キャンセル
          </button>
          <button
            type="submit"
            disabled={busy}
            className="bg-navy-900 hover:bg-navy-800 rounded-md px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? '確認中…' : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  )
}
