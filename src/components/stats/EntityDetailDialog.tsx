"use client";

import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import { useEffect, useId } from "react";

import type { StatsKind } from "@/components/stats/RankingList";
import { shootRecordHref, type ShootRecord } from "@/lib/queries/archives";
import { loadModelShoots, loadOrganizerModels } from "@/lib/queries/stats";

export interface SelectedEntity {
  id: string;
  name: string;
}

/** 名前を押したときの詳細。モデルは各撮影、撮影会は撮影したモデルを出す */
export function EntityDetailDialog({
  kind,
  entity,
  onClose,
}: {
  kind: StatsKind;
  entity: SelectedEntity;
  onClose: () => void;
}) {
  const titleId = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 py-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="bg-surface border-border flex max-h-full w-full max-w-lg flex-col rounded-lg border p-5 shadow-lg"
      >
        <h2 id={titleId} className="text-base font-semibold break-words">
          {entity.name}
          <span className="text-muted ml-2 text-xs font-normal">
            {kind === "models" ? "の撮影" : "で撮影したモデル"}
          </span>
        </h2>
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
          {kind === "models" ? (
            <ModelShootList id={entity.id} />
          ) : (
            <OrganizerModelList id={entity.id} />
          )}
        </div>
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="border-border hover:bg-navy-50 rounded-md border px-4 py-2 text-sm dark:hover:bg-white/5"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}

function ShootRow({ record, planned }: { record: ShootRecord; planned?: boolean }) {
  return (
    <li>
      <Link
        href={shootRecordHref("detail", record)}
        className="hover:bg-navy-50 block px-3 py-2.5 text-sm dark:hover:bg-white/5"
      >
        <span className="block font-medium break-words">
          {record.title}
          {planned && (
            <span className="text-muted ml-2 text-xs font-normal">予定</span>
          )}
        </span>
        <span className="text-muted block text-xs tabular-nums">
          {record.shootDate}
          {record.venueName ? `　${record.venueName}` : ""}
        </span>
      </Link>
    </li>
  );
}

function ModelShootList({ id }: { id: string }) {
  const data = useLiveQuery(() => loadModelShoots(id), [id], null);
  if (data === null) return <p className="text-muted text-sm">読み込み中…</p>;
  if (data.past.length + data.upcoming.length === 0)
    return <p className="text-muted text-sm">撮影はありません</p>;
  return (
    <ul className="border-border divide-border divide-y rounded-lg border">
      {data.upcoming.map((r) => (
        <ShootRow key={`${r.source}-${r.id}`} record={r} planned />
      ))}
      {data.past.map((r) => (
        <ShootRow key={`${r.source}-${r.id}`} record={r} />
      ))}
    </ul>
  );
}

function OrganizerModelList({ id }: { id: string }) {
  const models = useLiveQuery(() => loadOrganizerModels(id), [id], null);
  if (models === null) return <p className="text-muted text-sm">読み込み中…</p>;
  if (models.length === 0)
    return <p className="text-muted text-sm">撮影モデルはいません</p>;
  return (
    <ul className="border-border divide-border divide-y rounded-lg border">
      {models.map((m) => (
        <li key={m.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
          <span className="min-w-0 flex-1">
            <span className="block font-medium break-words">{m.name}</span>
            <span className="text-muted block text-xs tabular-nums">
              最新 {m.lastDate ?? "—"}
            </span>
          </span>
          {m.plannedCount > 0 && (
            <span className="shrink-0 text-right">
              <span className="text-muted block text-xs">予定</span>
              <span className="block tabular-nums">{m.plannedCount}</span>
            </span>
          )}
          <span className="shrink-0 text-right">
            <span className="text-muted block text-xs">撮影回数</span>
            <span className="block font-semibold tabular-nums">{m.shootCount}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
