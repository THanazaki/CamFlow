"use client";

import { useLiveQuery } from "dexie-react-hooks";

import { loadOverviewStats } from "@/lib/queries/stats";

export default function OverviewStatsPage() {
  const stats = useLiveQuery(() => loadOverviewStats(), [], null);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">全体情報</h1>
        <p className="text-muted mt-1 text-sm">
          撮影日を過ぎた確定済みの撮影と、過去撮影登録で登録した撮影の通算です。撮影予定は、確定済みでまだ撮影日時になっていない撮影を数えます。
        </p>
      </header>

      {!stats ? (
        <p className="text-muted text-sm">読み込み中…</p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="通算撮影モデル数" value={stats.modelCount} unit="人" />
            <Tile label="通算個撮モデル数" value={stats.soloModelCount} unit="人" />
            <Tile label="利用撮影会数" value={stats.organizerCount} unit="団体" />
            <Tile label="通算利用撮影回数" value={stats.useCount} unit="回" />
          </div>

          <section className="bg-surface border-border rounded-lg border">
            <h2 className="border-border border-b px-4 py-3 text-sm font-medium">
              月別撮影回数
            </h2>
            {stats.months.length === 0 ? (
              <p className="text-muted px-4 py-6 text-center text-xs">
                撮影のデータはありません
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-muted text-xs">
                  <tr>
                    <th className="px-4 py-2 text-left font-normal">月</th>
                    <th className="px-4 py-2 text-right font-normal">撮影回数</th>
                    <th className="px-4 py-2 text-right font-normal">予定</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.months.map((m) => (
                    <tr key={m.month} className="border-border border-t">
                      <td className="px-4 py-2">
                        {m.month.slice(0, 4)}年{Number(m.month.slice(5))}月
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {m.shootCount}回
                      </td>
                      <td className="text-muted px-4 py-2 text-right tabular-nums">
                        {m.plannedCount > 0 ? `${m.plannedCount}回` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, unit }: { label: string; value: number; unit: string }) {
  return (
    <div className="bg-surface border-border rounded-lg border px-4 py-4">
      <p className="text-muted text-xs">{label}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums">
        {value}
        <span className="text-muted ml-1 text-sm font-normal">{unit}</span>
      </p>
    </div>
  );
}
