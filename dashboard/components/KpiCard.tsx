import { Sparkline } from "@/components/Sparkline"

/** One figure, its change vs the previous period, and its daily trend. */
export function KpiCard({ label, value, change, trend, invert = false }: {
  label: string
  value: string
  /** Fractional change vs the previous period; null = no baseline. */
  change: number | null
  trend?: number[]
  /** True when a rise is bad (failures, dismiss rate). */
  invert?: boolean
}) {
  const good = change == null || change === 0 ? null : (change > 0) !== invert
  return (
    <div className="rounded-lg border border-outline_variant bg-surface p-3" data-testid="kpi-card">
      <p className="text-[11px] font-medium uppercase tracking-wide text-secondary">{label}</p>
      <div className="mt-1 flex items-baseline gap-2">
        <p className="font-display text-xl font-bold tracking-tight">{value}</p>
        <span className={`font-mono text-[11px] ${good == null ? "text-secondary" : good ? "text-tertiary" : "text-error"}`}>
          {change == null ? "—" : `${change > 0 ? "+" : ""}${(change * 100).toFixed(0)}%`}
        </span>
      </div>
      {trend && <div className="mt-1"><Sparkline data={trend} /></div>}
    </div>
  )
}
