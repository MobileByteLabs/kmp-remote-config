import Link from "next/link"
import { requireUser } from "@/lib/require-user"
import { currentEnvironment } from "@/lib/current-environment"
import { RANGES, dauFromRows, dayList, delta, fmtNum, fmtPct, kpis, loadMetrics, parseRange, platformMix, series, topBy, type DailyRow } from "@/lib/metrics"
import { KpiCard } from "@/components/KpiCard"
import { PlatformMixBar } from "@/components/PlatformMixBar"
import { AnalyticsCharts } from "@/components/AnalyticsCharts"

type Search = { range?: string; platform?: string | string[]; version?: string | string[]; country?: string | string[] }

const list = (v: string | string[] | undefined) => (v == null ? [] : Array.isArray(v) ? v : [v]).filter(Boolean)
const distinct = (rows: DailyRow[], k: keyof DailyRow) => [...new Set(rows.map((r) => String(r[k] || "unknown")))].sort()
const STORAGE_WARN_BYTES = 350 * 1024 * 1024

/**
 * One product's usage. Filters live in the query string so a view can be shared by link.
 *
 * Unfiltered, DAU comes from `metrics_daily_app` (true distinct devices). With any filter it is
 * summed from the dimensioned rows instead — a device seen on two app versions the same day counts
 * twice — and the card says so.
 */
export default async function AnalyticsPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { supabase } = await requireUser()
  const range = parseRange(searchParams.range)
  const env = await currentEnvironment()
  const [{ rows, dau }, { data: size }] = await Promise.all([
    loadMetrics(supabase, range, { appIds: [params.id], environment: env }),
    supabase.rpc("metrics_storage_bytes"),
  ])

  const sel = { platform: list(searchParams.platform), version: list(searchParams.version), country: list(searchParams.country) }
  const filtered = sel.platform.length + sel.version.length + sel.country.length > 0
  const pick = (r: DailyRow) =>
    (!sel.platform.length || sel.platform.includes(r.platform || "unknown")) &&
    (!sel.version.length || sel.version.includes(r.app_version || "unknown")) &&
    (!sel.country.length || sel.country.includes(r.country || "unknown"))
  const view = rows.filter(pick)
  const viewDau = filtered ? dauFromRows(view) : dau

  const today = new Date()
  const cur = dayList(range, today)
  const curSet = new Set(cur)
  const c = kpis(view, viewDau, cur)
  const p = kpis(view, viewDau, dayList(range, today, range))
  const inRange = view.filter((r) => curSet.has(r.day))
  const options = rows.filter((r) => curSet.has(r.day))
  const qs = (r: number) => {
    const u = new URLSearchParams()
    u.set("range", String(r))
    for (const [k, vs] of Object.entries(sel)) vs.forEach((v) => u.append(k, v))
    return `?${u}`
  }

  return (
    <main className="space-y-5 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Analytics</h1>
          <p className="text-sm text-secondary">Rolled up hourly from SDK events · environment {env}</p>
        </div>
        <nav className="inline-flex rounded-md border border-outline_variant bg-surface p-0.5" aria-label="Date range">
          {RANGES.map((r) => (
            <Link key={r} href={qs(r)} aria-current={r === range ? "page" : undefined}
              className={`rounded px-3 py-1 text-xs font-semibold ${r === range ? "bg-primary text-on_primary" : "text-secondary hover:text-on_surface"}`}>
              {r} days
            </Link>
          ))}
        </nav>
      </header>

      {typeof size === "number" && size > STORAGE_WARN_BYTES && (
        <div role="alert" data-testid="storage-warning"
          className="flex gap-2 rounded-lg border border-warning/30 bg-warning_container p-3 text-sm text-on_warning_container">
          <span className="material-symbols-outlined text-[20px]" aria-hidden>warning</span>
          Database is at {(size / 1048576).toFixed(0)} MB of the 500 MB free tier. Raw events older than 90 days are purged
          nightly; lower event volume or upgrade before it fills.
        </div>
      )}

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border border-outline_variant bg-surface p-3" data-testid="analytics-filters">
        <input type="hidden" name="range" value={range} />
        {([["platform", "Platform", distinct(options, "platform")], ["version", "App version", distinct(options, "app_version")],
          ["country", "Country", distinct(options, "country")]] as const).map(([name, label, opts]) => (
          <label key={name} className="text-xs font-medium text-secondary">
            {label}
            <select name={name} multiple defaultValue={sel[name]} size={Math.min(4, Math.max(2, opts.length))}
              className="mt-1 block min-w-[9rem] rounded-md border border-outline_variant bg-surface px-2 py-1 text-sm text-on_surface">
              {opts.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
        ))}
        <button className="rounded-md bg-primary px-3.5 py-2 text-sm font-semibold text-on_primary">Apply</button>
        {/* Presets: a KMP app is every platform combined; "mobile" is the two phone targets. */}
        <Link href={`?range=${range}`} className="rounded-full border border-outline_variant px-3 py-1.5 text-xs font-medium hover:bg-surface_variant">KMP · all platforms</Link>
        <Link href={`?range=${range}&platform=android&platform=ios`} className="rounded-full border border-outline_variant px-3 py-1.5 text-xs font-medium hover:bg-surface_variant">Mobile</Link>
        {filtered && <Link href={`?range=${range}`} className="py-2 text-sm text-secondary hover:underline">Clear</Link>}
      </form>

      {rows.length === 0 && dau.length === 0 ? (
        <p className="rounded-lg border border-dashed border-outline_variant p-8 text-center text-sm text-secondary" data-testid="no-events">
          No events yet — SDK ≥ 5.1 reports usage once <code className="font-mono">logEvent</code>/fetches start.
        </p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6" data-testid="analytics-kpis">
            <KpiCard label={filtered ? "Avg DAU (approx.)" : "Avg DAU"} value={fmtNum(c.dau)} change={delta(c.dau, p.dau)} />
            <KpiCard label="Fetches" value={fmtNum(c.fetches)} change={delta(c.fetches, p.fetches)} />
            <KpiCard label="Fetch failures" value={fmtNum(c.failures)} change={delta(c.failures, p.failures)} invert />
            <KpiCard label="Impressions" value={fmtNum(c.impressions)} change={delta(c.impressions, p.impressions)} />
            <KpiCard label="CTR" value={fmtPct(c.ctr)} change={delta(c.ctr, p.ctr)} />
            <KpiCard label="Dismiss rate" value={fmtPct(c.dismissRate)} change={delta(c.dismissRate, p.dismissRate)} invert />
          </div>
          <div className="rounded-lg border border-outline_variant bg-surface p-4">
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-secondary">Platform mix (device-days)</h3>
            <PlatformMixBar mix={platformMix(inRange)} />
          </div>
          <AnalyticsCharts data={series(view, viewDau, cur)} />
          <div className="grid gap-4 lg:grid-cols-3">
            <TopTable title="Top app versions" rows={topBy(inRange, "app_version")} />
            <TopTable title="Top countries" rows={topBy(inRange, "country")} />
            <div className="rounded-lg border border-outline_variant bg-surface p-4" data-testid="kill-switch-hits">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-secondary">Kill-switch hits</h3>
              <p className="mt-2 font-display text-2xl font-bold">{fmtNum(c.killSwitches)}</p>
              <p className="mt-1 text-xs text-secondary">Fetches answered with the SDK disabled in this period.</p>
            </div>
          </div>
        </>
      )}
    </main>
  )
}

function TopTable({ title, rows }: { title: string; rows: { key: string; devices: number; fetches: number; impressions: number }[] }) {
  return (
    <div className="overflow-hidden rounded-lg border border-outline_variant bg-surface">
      <h3 className="px-4 pt-4 text-[11px] font-semibold uppercase tracking-wide text-secondary">{title}</h3>
      <table className="mt-2 w-full text-left text-sm">
        <thead className="text-[11px] uppercase tracking-wide text-secondary">
          <tr><th className="px-4 py-1.5 font-semibold">Value</th><th className="px-4 py-1.5 text-right font-semibold">Device-days</th><th className="px-4 py-1.5 text-right font-semibold">Fetches</th></tr>
        </thead>
        <tbody className="divide-y divide-outline_variant">
          {rows.length === 0 && <tr><td colSpan={3} className="px-4 py-3 text-secondary">No data in range</td></tr>}
          {rows.map((r) => (
            <tr key={r.key}><td className="px-4 py-1.5 font-mono text-xs">{r.key}</td><td className="px-4 py-1.5 text-right">{fmtNum(r.devices)}</td><td className="px-4 py-1.5 text-right">{fmtNum(r.fetches)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
