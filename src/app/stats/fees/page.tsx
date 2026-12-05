"use client";

import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";

import { feePaymentTimingLabel } from "@/lib/fee-payment";
import { shootRecordHref } from "@/lib/queries/archives";
import { loadFeeStats } from "@/lib/queries/stats";

const yen = (n: number) => `¥${n.toLocaleString("ja-JP")}`;

export default function FeeStatsPage() {
  const months = useLiveQuery(() => loadFeeStats(), [], null);
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">撮影料情報</h1>
        <p className="text-muted mt-1 text-sm">
          撮影料を支払う月ごとの合計です（支払済みは確定情報を登録した月、事前は支払日の月、当日は撮影日の月）。月をタップすると内訳を表示します。過去撮影登録の撮影は含みません。
        </p>
      </header>

      {!months ? (
        <p className="text-muted text-sm">読み込み中…</p>
      ) : months.length === 0 ? (
        <p className="text-muted text-sm">撮影料のデータはありません</p>
      ) : (
        <ul className="bg-surface border-border divide-border divide-y rounded-lg border">
          {months.map((m) => {
            const expanded = open === m.month;
            return (
              <li key={m.month}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : m.month)}
                  className="hover:bg-navy-50 dark:hover:bg-navy-900 flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                >
                  <span className="text-sm font-medium">
                    {m.month.slice(0, 4)}年{Number(m.month.slice(5))}月
                  </span>
                  <span className="text-right">
                    <span className="font-semibold tabular-nums">{yen(m.total)}</span>
                    {m.planned > 0 && (
                      <span className="text-muted block text-[11px]">
                        うち予定 {yen(m.planned)}
                      </span>
                    )}
                  </span>
                </button>
                {expanded && (
                  <ul className="bg-navy-50/50 dark:bg-navy-950/40 divide-border divide-y px-4">
                    {m.items.map((it) => (
                      <li key={`${it.source}:${it.id}`} className="flex items-start justify-between gap-3 py-2 text-sm">
                        <div className="min-w-0">
                          <Link
                            href={shootRecordHref("detail", it)}
                            className="text-navy-700 dark:text-navy-200 break-words underline-offset-2 hover:underline"
                          >
                            {it.title}
                          </Link>
                          <p className="text-muted text-xs">
                            撮影日 {it.shootDate.replaceAll("-", "/")}
                            {it.paymentTiming && ` ・ ${feePaymentTimingLabel(it.paymentTiming)}`}
                            {it.paymentDate && `（${it.paymentDate.replaceAll("-", "/")}）`}
                            {it.planned && " ・ 予定"}
                          </p>
                        </div>
                        <span className="tabular-nums">{yen(it.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
