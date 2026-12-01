import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * Analytics read model over 06's rollups (`metrics_daily`, `metrics_daily_app`).
 *
 * Read with the signed-in client so RLS (`is_app_member`) scopes every row — no RPC, no service
 * role. Bucketing happens here: the rollups are already one row per day × dimension, so the
 * largest product at 90 days is a few thousand rows.
 */

export const RANGES = [7, 30, 90] as const
export type Range = (typeof RANGES)[number]

export function parseRange(v: string | string[] | undefined): Range {
  const n = Number(Array.isArray(v) ? v[0] : v)
  return (RANGES as readonly number[]).includes(n) ? (n as Range) : 7
}

export type DailyRow = {
  app_id: string
  day: string
  platform: string
  app_version: string
  country: string
  devices: number
  fetches: number
  fetch_failures: number
  impressions: number
  dismisses: number
  actions: number
  kill_switches: number
}
export type DauRow = { app_id: string; day: string; dau: number }

export type Kpis = {
  /** Average daily active devices over the period. */
  dau: number
  fetches: number
  failures: number
  impressions: number
  dismisses: number
  actions: number
  killSwitches: number
  /** actions ÷ impressions; null when nothing was shown (never a fake 0 %). */
  ctr: number | null
  dismissRate: number | null
}

export type DayPoint = {
  day: string
  dau: number
  fetches: number
  failures: number
  impressions: number
  dismisses: number
  actions: number
}

/** The `n` ISO days ending at `today` (inclusive), oldest first. */
export function dayList(n: number, today: Date, offset = 0): string[] {
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - offset * 864e5
  return Array.from({ length: n }, (_, i) => new Date(end - (n - 1 - i) * 864e5).toISOString().slice(0, 10))
}

const ratio = (num: number, den: number) => (den > 0 ? num / den : null)

/** DAU per day from the dimensioned rows — used when a platform/version/country filter applies. */
export function dauFromRows(rows: DailyRow[]): DauRow[] {
  const m = new Map<string, DauRow>()
  for (const r of rows) {
    const k = `${r.app_id}|${r.day}`
    const cur = m.get(k) ?? { app_id: r.app_id, day: r.day, dau: 0 }
    cur.dau += r.devices
    m.set(k, cur)
  }
  return [...m.values()]
}

export function series(rows: DailyRow[], dau: DauRow[], days: string[]): DayPoint[] {
  const by = new Map(days.map((d) => [d, { day: d, dau: 0, fetches: 0, failures: 0, impressions: 0, dismisses: 0, actions: 0 }]))
  for (const r of rows) {
    const p = by.get(r.day)
    if (!p) continue
    p.fetches += r.fetches
    p.failures += r.fetch_failures
    p.impressions += r.impressions
    p.dismisses += r.dismisses
    p.actions += r.actions
  }
  for (const r of dau) {
    const p = by.get(r.day)
    if (p) p.dau += r.dau
  }
  return [...by.values()]
}

export function kpis(rows: DailyRow[], dau: DauRow[], days: string[]): Kpis {
  const set = new Set(days)
  const k = { dau: 0, fetches: 0, failures: 0, impressions: 0, dismisses: 0, actions: 0, killSwitches: 0 }
  for (const r of rows) {
    if (!set.has(r.day)) continue
    k.fetches += r.fetches
    k.failures += r.fetch_failures
    k.impressions += r.impressions
    k.dismisses += r.dismisses
    k.actions += r.actions
    k.killSwitches += r.kill_switches
  }
  const dauSum = dau.filter((r) => set.has(r.day)).reduce((n, r) => n + r.dau, 0)
  k.dau = days.length ? Math.round(dauSum / days.length) : 0
  return { ...k, ctr: ratio(k.actions, k.impressions), dismissRate: ratio(k.dismisses, k.impressions) }
}

/** Fractional change vs the previous period; null when there is no previous baseline. */
export function delta(cur: number | null, prev: number | null): number | null {
  if (cur == null || prev == null || prev === 0) return null
  return (cur - prev) / prev
}

export function fmtPct(v: number | null, digits = 1): string {
  return v == null ? "—" : `${(v * 100).toFixed(digits)}%`
}

export function fmtNum(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}k` : n.toLocaleString("en-US")
}

/** Device-days per platform, largest first. */
export function platformMix(rows: DailyRow[]): { platform: string; value: number }[] {
  const m = new Map<string, number>()
  for (const r of rows) m.set(r.platform || "unknown", (m.get(r.platform || "unknown") ?? 0) + r.devices)
  return [...m.entries()].map(([platform, value]) => ({ platform, value })).filter((x) => x.value > 0)
    .sort((a, b) => b.value - a.value)
}

/** Rows grouped by one dimension, summed, largest first by devices. */
export function topBy(rows: DailyRow[], dim: "app_version" | "country", limit = 10) {
  const m = new Map<string, { key: string; devices: number; fetches: number; impressions: number }>()
  for (const r of rows) {
    const key = r[dim] || "unknown"
    const cur = m.get(key) ?? { key, devices: 0, fetches: 0, impressions: 0 }
    cur.devices += r.devices
    cur.fetches += r.fetches
    cur.impressions += r.impressions
    m.set(key, cur)
  }
  return [...m.values()].sort((a, b) => b.devices - a.devices).slice(0, limit)
}

export type AppMetrics = {
  appId: string
  current: Kpis
  previous: Kpis
  series: DayPoint[]
  mix: { platform: string; value: number }[]
  hasEvents: boolean
}

export function buildAppMetrics(appId: string, rows: DailyRow[], dau: DauRow[], range: Range, today: Date): AppMetrics {
  const cur = dayList(range, today)
  const prev = dayList(range, today, range)
  const mine = rows.filter((r) => r.app_id === appId)
  const myDau = dau.filter((r) => r.app_id === appId)
  const curSet = new Set(cur)
  return {
    appId,
    current: kpis(mine, myDau, cur),
    previous: kpis(mine, myDau, prev),
    series: series(mine, myDau, cur),
    mix: platformMix(mine.filter((r) => curSet.has(r.day))),
    hasEvents: mine.length > 0 || myDau.length > 0,
  }
}

/** Sum of every product's KPIs — the fleet totals row. Ratios are recomputed, never averaged. */
export function sumKpis(list: Kpis[]): Kpis {
  const s = list.reduce(
    (a, k) => ({
      dau: a.dau + k.dau, fetches: a.fetches + k.fetches, failures: a.failures + k.failures,
      impressions: a.impressions + k.impressions, dismisses: a.dismisses + k.dismisses,
      actions: a.actions + k.actions, killSwitches: a.killSwitches + k.killSwitches,
    }),
    { dau: 0, fetches: 0, failures: 0, impressions: 0, dismisses: 0, actions: 0, killSwitches: 0 },
  )
  return { ...s, ctr: ratio(s.actions, s.impressions), dismissRate: ratio(s.dismisses, s.impressions) }
}

const DAILY_COLS = "app_id, day, platform, app_version, country, devices, fetches, fetch_failures, impressions, dismisses, actions, kill_switches"

/** PostgREST caps a response at 1000 rows; page until a short page comes back. */
async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

/**
 * Two ranges' worth of rollups (current + previous, for deltas) for the given products, or every
 * product the caller can read when `appIds` is omitted.
 */
export async function loadMetrics(
  supabase: SupabaseClient,
  range: Range,
  opts: { appIds?: string[]; environment?: string; today?: Date } = {},
): Promise<{ rows: DailyRow[]; dau: DauRow[] }> {
  const from = dayList(range * 2, opts.today ?? new Date())[0]
  const env = opts.environment ?? "prod"
  const ids = opts.appIds
  const [rows, dau] = await Promise.all([
    all<DailyRow>((a, b) => {
      let q = supabase.from("metrics_daily").select(DAILY_COLS).eq("environment", env).gte("day", from)
      if (ids) q = q.in("app_id", ids)
      return q.order("day").range(a, b) as unknown as PromiseLike<{ data: DailyRow[] | null; error: { message: string } | null }>
    }),
    all<DauRow>((a, b) => {
      let q = supabase.from("metrics_daily_app").select("app_id, day, dau").eq("environment", env).gte("day", from)
      if (ids) q = q.in("app_id", ids)
      return q.order("day").range(a, b) as unknown as PromiseLike<{ data: DauRow[] | null; error: { message: string } | null }>
    }),
  ])
  return { rows, dau }
}
