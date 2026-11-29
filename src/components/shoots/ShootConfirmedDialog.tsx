'use client'

import { useEffect, useId, useRef } from 'react'

/**
 * 撮影を確定した後の画面。Google カレンダーの登録画面を開ける。
 * 保存の完了後に window.open するとポップアップとして止められるので、リンクを押してもらう。
 */
export function ShootConfirmedDialog({
  calendarUrl,
  onClose,
}: {
  calendarUrl: string
  onClose: () => void
}) {
  const titleId = useId()
  const linkRef = useRef<HTMLAnchorElement>(null)

  useEffect(() => {
    linkRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    // 追加する前に閉じてしまわないように、外側のクリックでは閉じない
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 py-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-surface border-border w-full max-w-md rounded-lg border p-5 shadow-lg"
      >
        <h2 id={titleId} className="text-base font-semibold">
          撮影を確定しました
        </h2>
        <p className="text-muted mt-1 text-sm">
          Google カレンダーの画面で「保存」を押すと、予定が追加されます（通信が必要です）。後で撮影を変更・中止しても、カレンダーには反映されません。
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="border-border hover:bg-navy-50 rounded-md border px-4 py-2 text-sm dark:hover:bg-white/5"
          >
            閉じる
          </button>
          <a
            ref={linkRef}
            href={calendarUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="bg-navy-900 hover:bg-navy-800 rounded-md px-4 py-2 text-sm font-medium text-white"
          >
            Google カレンダーに追加
          </a>
        </div>
      </div>
    </div>
  )
}
