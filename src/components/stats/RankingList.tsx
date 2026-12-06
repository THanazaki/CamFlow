"use client";

import type { HistoryStats } from "@/lib/queries/stats";
import { rankBy } from "@/lib/ranking";

export type StatsKind = "models" | "organizers";

/** 個撮回数のランキング。個撮の実績（予定は含めない）の多い順に全件 */
export function RankingList({
  kind,
  stats,
  metric = "solo",
  onSelect,
}: {
  kind: StatsKind;
  stats: HistoryStats;
  /** 並べる数。"models" は撮影会別だけ（撮影したモデルの人数） */
  metric?: "solo" | "models";
  onSelect?: (e: { id: string; name: string }) => void;
}) {
  const byModels = kind === "organizers" && metric === "models";
  const rows = byModels
    ? rankBy(stats.organizers, (o) => o.modelCount, Infinity).map((r) => ({
        id: r.item.id,
        rank: r.rank,
        name: r.item.name,
        count: r.item.modelCount,
        lastDate: r.item.lastDate,
        extras: [
          { label: "撮影会利用回数", value: r.item.useCount },
          { label: "個撮回数", value: r.item.soloCount },
        ],
      }))
    : kind === "models"
      ? rankBy(stats.models, (m) => m.soloCount, Infinity).map((r) => ({
          id: r.item.id,
          rank: r.rank,
          name: r.item.name,
          count: r.item.soloCount,
          lastDate: r.item.lastDate,
          extras: [] as { label: string; value: number }[],
        }))
      : rankBy(stats.organizers, (o) => o.soloCount, Infinity).map((r) => ({
          id: r.item.id,
          rank: r.rank,
          name: r.item.name,
          count: r.item.soloCount,
          lastDate: r.item.lastDate,
          extras: [
            { label: "撮影会利用回数", value: r.item.useCount },
            { label: "撮影会利用予定回数", value: r.item.plannedUseCount },
            { label: "撮影モデル数", value: r.item.modelCount },
          ],
        }));
  const unit = byModels ? "撮影モデル数" : "個撮回数";

  return (
    <section aria-label="ランキング" className="space-y-3">
      <p className="text-muted text-xs">
        {byModels
          ? "撮影したモデルの人数が多い順に、撮影実績のある撮影会をすべて表示します（撮影予定は含めません）。同じ数は同順位です。"
          : `個撮の回数が多い順に、個撮の実績がある${kind === "models" ? "モデル" : "撮影会"}をすべて表示します（撮影予定は含めません）。同じ数は同順位です。`}
      </p>
      {rows.length === 0 ? (
        <div className="border-border text-muted rounded-lg border border-dashed p-8 text-center text-sm">
          {byModels
            ? "撮影実績のある撮影会はまだありません"
            : `個撮の実績のある${kind === "models" ? "モデル" : "撮影会"}はまだありません`}
        </div>
      ) : (
        <ol className="bg-surface border-border divide-border divide-y rounded-lg border">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm"
            >
              <span
                className={`w-8 shrink-0 text-center text-base font-semibold tabular-nums ${
                  row.rank <= 3
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-muted"
                }`}
              >
                {row.rank}
              </span>
              <span className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => onSelect?.({ id: row.id, name: row.name })}
                  className="text-navy-700 dark:text-navy-200 block max-w-full text-left font-medium break-words underline-offset-2 hover:underline sm:truncate"
                >
                  {row.name}
                </button>
                <span className="text-muted block text-xs tabular-nums">
                  最新 {row.lastDate ?? "—"}
                </span>
              </span>
              <span className="flex w-full shrink-0 gap-4 pl-11 sm:w-auto sm:pl-0 sm:text-right">
                {row.extras.map((x) => (
                  <span key={x.label}>
                    <span className="text-muted block text-xs">{x.label}</span>
                    <span className="block tabular-nums">{x.value}</span>
                  </span>
                ))}
                <span>
                  <span className="text-muted block text-xs">{unit}</span>
                  <span className="block font-semibold tabular-nums">
                    {row.count}
                  </span>
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
