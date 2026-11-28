import { buildAppMetrics, dayList, delta, fmtPct, kpis, parseRange, platformMix, series, sumKpis, topBy, type DailyRow } from "@/lib/metrics"

const today = new Date("2026-11-28T15:00:00Z")
const row = (day: string, o: Partial<DailyRow> = {}): DailyRow => ({
  app_id: "A", day, platform: "android", app_version: "1.0", country: "IN",
  devices: 0, fetches: 0, fetch_failures: 0, impressions: 0, dismisses: 0, actions: 0, kill_switches: 0, ...o,
})

describe("metrics", () => {
  it("parses the range, defaulting to 7", () => {
    expect(parseRange("30")).toBe(30)
    expect(parseRange("90")).toBe(90)
    expect(parseRange("5")).toBe(7)
    expect(parseRange(undefined)).toBe(7)
  })

  it("lists days oldest first, ending today, and the previous window before it", () => {
    expect(dayList(3, today)).toEqual(["2026-11-26", "2026-11-27", "2026-11-28"])
    expect(dayList(3, today, 3)).toEqual(["2026-11-23", "2026-11-24", "2026-11-25"])
  })

  it("never divides by zero: no impressions → CTR '—', not 0%", () => {
    const k = kpis([row("2026-11-28", { fetches: 4 })], [], dayList(7, today))
    expect(k.ctr).toBeNull()
    expect(fmtPct(k.ctr)).toBe("—")
    expect(k.fetches).toBe(4)
  })

  it("computes CTR, dismiss rate and average DAU", () => {
    const days = dayList(2, today)
    const k = kpis(
      [row("2026-11-27", { impressions: 10, actions: 2, dismisses: 5 }), row("2026-11-28", { impressions: 10, actions: 3 })],
      [{ app_id: "A", day: "2026-11-27", dau: 4 }, { app_id: "A", day: "2026-11-28", dau: 6 }],
      days,
    )
    expect(k.ctr).toBeCloseTo(0.25)
    expect(k.dismissRate).toBeCloseTo(0.25)
    expect(k.dau).toBe(5)
  })

  it("deltas vs the previous period, null without a baseline", () => {
    expect(delta(15, 10)).toBeCloseTo(0.5)
    expect(delta(5, 0)).toBeNull()
    expect(delta(null, 3)).toBeNull()
  })

  it("splits current and previous periods and zero-fills the series", () => {
    const m = buildAppMetrics(
      "A",
      [row("2026-11-28", { fetches: 9, devices: 3 }), row("2026-11-20", { fetches: 3, devices: 1 }), row("2026-11-28", { app_id: "B", fetches: 100 })],
      [],
      7,
      today,
    )
    expect(m.current.fetches).toBe(9)
    expect(m.previous.fetches).toBe(3)
    expect(m.series).toHaveLength(7)
    expect(m.series[6]).toMatchObject({ day: "2026-11-28", fetches: 9 })
    expect(m.mix).toEqual([{ platform: "android", value: 3 }])
    expect(m.hasEvents).toBe(true)
    expect(buildAppMetrics("C", [], [], 7, today).hasEvents).toBe(false)
  })

  it("sums the fleet and recomputes ratios rather than averaging them", () => {
    const days = dayList(1, today)
    const a = kpis([row("2026-11-28", { impressions: 100, actions: 1 })], [], days)
    const b = kpis([row("2026-11-28", { impressions: 1, actions: 1 })], [], days)
    expect(sumKpis([a, b]).ctr).toBeCloseTo(2 / 101)
  })

  it("ranks platform mix and top dimensions by devices", () => {
    const rows = [row("d", { platform: "ios", devices: 2, app_version: "2.0" }), row("d", { devices: 5 }), row("d", { platform: "", devices: 1 })]
    expect(platformMix(rows).map((x) => x.platform)).toEqual(["android", "ios", "unknown"])
    expect(topBy(rows, "app_version")[0]).toMatchObject({ key: "1.0", devices: 6 })
    expect(series(rows, [], ["d"])[0].fetches).toBe(0)
  })
})
