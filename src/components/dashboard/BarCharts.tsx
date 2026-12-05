import type { DashboardCharts } from '@/lib/queries/stats'

const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`
const monthLabel = (m: string) => `${Number(m.slice(5))}月`

function ChartCard({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="bg-surface border-border rounded-lg border">
      <header className="border-border flex flex-wrap items-baseline justify-between gap-x-3 border-b px-4 py-3">
        <h2 className="text-sm font-medium whitespace-nowrap">{title}</h2>
        {note && <span className="text-muted text-xs">{note}</span>}
      </header>
      <div className="px-4 py-4">{children}</div>
    </section>
  )
}

const ACTUAL = 'bg-navy-600 dark:bg-navy-300'
/** 予定の色。撮影済みと見分けがつくよう、ネイビーと別の色相にする */
const PLANNED = 'bg-amber-400 dark:bg-amber-500'

function Legend() {
  return (
    <p className="text-muted mb-3 flex gap-4 text-[11px]">
      <span className="flex items-center gap-1.5">
        <span className={`${ACTUAL} inline-block size-2.5 rounded-sm`} />
        撮影済み
      </span>
      <span className="flex items-center gap-1.5">
        <span className={`${PLANNED} inline-block size-2.5 rounded-sm`} />
        予定
      </span>
    </p>
  )
}

/** 月別の縦棒グラフ（12本）。撮影済みの上に予定を積む */
function MonthlyBars({
  data,
  format,
}: {
  data: { month: string; value: number; planned: number }[]
  format: (n: number) => string
}) {
  const max = Math.max(...data.map((d) => d.value + d.planned), 0)
  if (max === 0) return <p className="text-muted py-6 text-center text-xs">この期間のデータはありません</p>
  return (
    <div className="flex h-44 items-end gap-1.5" role="img" aria-label="月別グラフ">
      {data.map((d) => {
        const total = d.value + d.planned
        return (
          <div key={d.month} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
            <span className="text-muted text-[10px] leading-none whitespace-nowrap">
              {total > 0 ? format(total) : ''}
            </span>
            <div
              className="flex w-full flex-col justify-end"
              style={{ height: `${(total / max) * 100}%`, minHeight: total > 0 ? 2 : 0 }}
              title={`${d.month}: 撮影済み ${format(d.value)} / 予定 ${format(d.planned)}`}
            >
              {d.planned > 0 && (
                <div className={`${PLANNED} w-full ${d.value === 0 ? 'rounded-t' : ''}`} style={{ flexGrow: d.planned }} />
              )}
              {d.value > 0 && <div className={`${ACTUAL} w-full rounded-t`} style={{ flexGrow: d.value }} />}
            </div>
            <span className="text-muted text-[10px] leading-none">{monthLabel(d.month)}</span>
          </div>
        )
      })}
    </div>
  )
}

export function DashboardBarCharts({ charts }: { charts: DashboardCharts }) {
  const maxModel = Math.max(...charts.models.map((m) => m.shootCount + m.plannedCount), 1)
  const hidden = charts.modelTotal - charts.models.length
  const period = '過去11か月＋翌月'
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartCard title="月別の撮影回数" note={period}>
        <Legend />
        <MonthlyBars
          data={charts.months.map((m) => ({ month: m.month, value: m.shootCount, planned: m.plannedCount }))}
          format={(n) => `${n}`}
        />
      </ChartCard>

      <ChartCard title="撮影料" note={`${period} / 支払月ごとの合計`}>
        <Legend />
        <MonthlyBars
          data={charts.months.map((m) => ({ month: m.month, value: m.fee, planned: m.plannedFee }))}
          format={yen}
        />
      </ChartCard>

      <div className="lg:col-span-2">
        <ChartCard
          title="モデルごとの撮影回数"
          note={hidden > 0 ? `${period} / 上位${charts.models.length}人（他${hidden}人）` : period}
        >
          {charts.models.length === 0 ? (
            <p className="text-muted py-6 text-center text-xs">この期間のデータはありません</p>
          ) : (
            <>
              <Legend />
              <ul className="space-y-2">
                {charts.models.map((m) => (
                  <li key={m.id} className="flex items-center gap-3 text-xs">
                    <span className="w-28 shrink-0 truncate sm:w-40" title={m.name}>{m.name}</span>
                    <div className="bg-navy-50 dark:bg-navy-900 flex h-4 flex-1 overflow-hidden rounded">
                      <div className={`${ACTUAL} h-full`} style={{ width: `${(m.shootCount / maxModel) * 100}%` }} />
                      <div className={`${PLANNED} h-full`} style={{ width: `${(m.plannedCount / maxModel) * 100}%` }} />
                    </div>
                    <span className="w-24 shrink-0 text-right tabular-nums">
                      {m.shootCount}回{m.plannedCount > 0 && `＋予定${m.plannedCount}`}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </ChartCard>
      </div>
    </div>
  )
}
