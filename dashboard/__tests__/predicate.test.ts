import { describePredicate, emptyConditionInput, parseSignalValue, toPredicate } from "@/lib/predicate"

/**
 * The condition builder writes what SQL `condition_matches` (027) and the TS evaluator read —
 * the key names here must be exactly the ones in contract/condition-vectors.json.
 */

test("only constrained keys are written", () => {
  expect(toPredicate({ ...emptyConditionInput(), name: "x" })).toEqual({})
})

test("every targeting key maps to the evaluator's name", () => {
  const p = toPredicate({
    ...emptyConditionInput(),
    name: "Pro users in India on new builds",
    platforms: ["android"],
    min_app_version: "4.0.0",
    min_build: "100", max_build: "200",
    min_os_version: "13", max_os_version: "",
    countries: "in, us",
    languages: "en, pt-BR",
    signals: [{ key: "tier", op: "eq", value: "pro" }, { key: "level", op: "gte", value: "10" }],
    first_open_after: "2026-01-01", first_open_before: "",
    starts_at: "2026-11-01T09:00", ends_at: "",
    percentile: "25",
  })
  expect(p).toMatchObject({
    platforms: ["android"],
    min_app_version: "4.0.0",
    min_build: 100, max_build: 200,
    min_os_version: "13",
    countries: ["IN", "US"],
    languages: ["en", "pt-BR"],
    signals: [{ key: "tier", op: "eq", value: "pro" }, { key: "level", op: "gte", value: 10 }],
    percentile: 25,
  })
  expect(p.first_open_after).toBe(new Date("2026-01-01").toISOString())
  expect(p.starts_at).toBe(new Date("2026-11-01T09:00").toISOString())
  expect(p).not.toHaveProperty("max_os_version")
  expect(p).not.toHaveProperty("ends_at")
})

test("signal rows with no key are dropped; `in` takes a comma list", () => {
  const p = toPredicate({
    ...emptyConditionInput(),
    signals: [{ key: "", op: "eq", value: "x" }, { key: "plan", op: "in", value: "gold, silver" }],
  })
  expect(p.signals).toEqual([{ key: "plan", op: "in", value: ["gold", "silver"] }])
})

test("signal values keep their type", () => {
  expect(parseSignalValue("eq", "true")).toBe(true)
  expect(parseSignalValue("eq", "12")).toBe(12)
  expect(parseSignalValue("eq", "pro")).toBe("pro")
  expect(parseSignalValue("contains", "12")).toBe("12") // substring match is always on text
})

test("percentile is clamped to 0..100", () => {
  expect(toPredicate({ ...emptyConditionInput(), percentile: "140" }).percentile).toBe(100)
  expect(toPredicate({ ...emptyConditionInput(), percentile: "-5" }).percentile).toBe(0)
})

test("describePredicate reads every key in plain language", () => {
  const text = describePredicate({
    platforms: ["ios"], min_build: 100, min_os_version: "16", countries: ["IN"], languages: ["en"],
    signals: [{ key: "tier", op: "eq", value: "pro" }], percentile: 10,
    first_open_after: "2026-01-01T00:00:00.000Z", starts_at: "2026-11-01T00:00:00.000Z",
  })
  for (const part of ["platform is ios", "build ≥ 100", "OS ≥ 16", "country is IN", "language is en",
    "tier = pro", "10% of devices", "first opened after", "from"]) {
    expect(text).toContain(part)
  }
  expect(describePredicate({})).toBe("matches everyone")
})
