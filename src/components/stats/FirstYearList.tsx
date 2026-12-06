"use client";

import { useState } from "react";

/** 初撮影年・初利用年の一覧の1行 */
export interface FirstYearItem {
  id: string;
  name: string;
  /** 撮影予定しか無いものは null */
  firstDate: string | null;
  /** 右側に出す件数 */
  count: number;
  /** 件数の左に並べる追加の項目 */
  extras?: { label: string; value: number }[];
}

/** 初日が無い（撮影予定しか無い）もののグループ名 */
const NO_SHOOT = "撮影予定のみ";

/**
 * 初撮影日（初利用日）の年ごとにまとめて出す。年は新しい順。
 * 年の中は初日の古い順（同じ日は渡された順＝50音順）。撮影予定しか無いものは最後にまとめる。
 */
export function FirstYearList({
  items,
  dateLabel,
  countLabel,
  emptyText,
  title,
  yearTabs = false,
  onSelect,
}: {
  items: FirstYearItem[];
  /** 「初撮影」「初利用」 */
  dateLabel: string;
  countLabel: string;
  emptyText: string;
  title: string;
  /** true なら年をタブで切り替え、選んだ年だけを出す（既定は全部の年を縦に並べる） */
  yearTabs?: boolean;
  onSelect?: (e: { id: string; name: string }) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const groups = new Map<string, FirstYearItem[]>();
  // 安定ソート。同じ日の中は渡された順（50音順）のまま
  const ordered = [...items].sort((a, b) =>
    (a.firstDate ?? "9").localeCompare(b.firstDate ?? "9"),
  );
  for (const m of ordered) {
    const key = m.firstDate ? `${m.firstDate.slice(0, 4)}年` : NO_SHOOT;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  const keys = [...groups.keys()].sort((a, b) => {
    if (a === NO_SHOOT || b === NO_SHOOT) return a === NO_SHOOT ? 1 : -1;
    return b.localeCompare(a);
  });

  if (keys.length === 0) {
    return (
      <div className="border-border text-muted rounded-lg border border-dashed p-8 text-center text-sm">
        {emptyText}
      </div>
    );
  }

  // 選んだ年が無くなったとき（データが変わったとき）は先頭の年に戻す
  const current = selected !== null && keys.includes(selected) ? selected : keys[0];
  const shown = yearTabs ? [current] : keys;

  return (
    <section aria-label={title} className="space-y-5">
      {yearTabs && (
        <div
          role="tablist"
          aria-label="年の切り替え"
          className="border-border flex gap-1 overflow-x-auto border-b"
        >
          {keys.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={current === key}
              onClick={() => setSelected(key)}
              className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap ${
                current === key
                  ? "border-navy-600 text-foreground"
                  : "text-muted hover:text-foreground border-transparent"
              }`}
            >
              {key}
              <span className="text-muted ml-1.5 text-xs font-normal tabular-nums">
                {groups.get(key)!.length}
              </span>
            </button>
          ))}
        </div>
      )}
      {shown.map((key) => (
        <div key={key} className="space-y-2">
          <h2 className="text-base font-semibold">
            {key}
            <span className="text-muted ml-2 text-xs font-normal tabular-nums">
              {groups.get(key)!.length}件
            </span>
          </h2>
          <ul className="bg-surface border-border divide-border divide-y rounded-lg border">
            {groups.get(key)!.map((m) => (
              <li
                key={m.id}
                className="flex items-center gap-3 px-4 py-3 text-sm"
              >
                <span className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onSelect?.({ id: m.id, name: m.name })}
                    className="text-navy-700 dark:text-navy-200 block text-left font-medium break-words underline-offset-2 hover:underline"
                  >
                    {m.name}
                  </button>
                  <span className="text-muted block text-xs tabular-nums">
                    {dateLabel} {m.firstDate ?? "—"}
                  </span>
                </span>
                {m.extras?.map((x) => (
                  <span key={x.label} className="shrink-0 text-right">
                    <span className="text-muted block text-xs">{x.label}</span>
                    <span className="block font-semibold tabular-nums">
                      {x.value}
                    </span>
                  </span>
                ))}
                <span className="shrink-0 text-right">
                  <span className="text-muted block text-xs">{countLabel}</span>
                  <span className="block font-semibold tabular-nums">
                    {m.count}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
