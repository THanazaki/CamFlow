'use client'

import { useLiveQuery } from 'dexie-react-hooks'
import Link from 'next/link'
import { useState } from 'react'

import { restoreShootRecord } from '@/lib/actions/archives'
import { loadHiddenShoots, shootRecordHref } from '@/lib/queries/archives'

/**
 * 非表示にした過去撮影の一覧。ここでは検索・統計の対象外のまま表示し、「元に戻す」で対象に戻す。
 * アカウント設定から開く。過去撮影の詳細で「非表示」にした直後にも、ここへ移る。
 */
export default function HiddenShootsPage() {
  const records = useLiveQuery(() => loadHiddenShoots(), [], null)
  const [error, setError] = useState<string | null>(null)

  const restore = async (source: 'slot' | 'history', id: string, title: string) => {
    if (!confirm(`「${title}」を元に戻します。検索・統計の対象になります。よろしいですか？`)) return
    setError(null)
    try {
      await restoreShootRecord(source, id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">非表示の過去撮影</h1>
          <p className="text-muted mt-1 text-sm">
            非表示にした撮影です。検索・統計・ダッシュボードには出ません。「元に戻す」で再び対象になります。
          </p>
        </div>
        <Link
          href="/settings/account"
          className="tap-target border-border hover:bg-navy-50 shrink-0 rounded-md border px-4 py-2 text-sm dark:hover:bg-white/5"
        >
          アカウント設定へ
        </Link>
      </header>

      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

      {records === null ? (
        <p className="text-muted text-sm">読み込み中…</p>
      ) : records.length === 0 ? (
        <div className="border-border text-muted rounded-lg border border-dashed p-8 text-center text-sm">
          非表示の撮影はありません
        </div>
      ) : (
        <>
          <p className="text-sm font-medium" role="status">
            {records.length} 件
          </p>
          <ul className="space-y-3">
            {records.map((r) => (
              <li
                key={`${r.source}:${r.id}`}
                className="bg-surface border-border flex flex-wrap items-center gap-3 rounded-lg border p-4"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-muted text-xs tabular-nums">{r.shootDate}</p>
                  <h2 className="mt-0.5 font-medium break-words">{r.title}</h2>
                  <p className="text-muted mt-0.5 text-sm break-words">
                    {r.modelNames.join('・') || 'モデルなし'}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Link
                    href={shootRecordHref('detail', r)}
                    className="tap-target border-border hover:bg-navy-50 rounded-md border px-3 py-1.5 text-xs dark:hover:bg-white/5"
                  >
                    詳細
                  </Link>
                  <button
                    type="button"
                    onClick={() => restore(r.source, r.id, r.title)}
                    className="tap-target bg-navy-900 hover:bg-navy-800 rounded-md px-3 py-1.5 text-xs font-medium text-white"
                  >
                    元に戻す
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
