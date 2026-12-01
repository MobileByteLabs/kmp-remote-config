import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fromFirebase, parseFirebaseCondition } from "../src/firebase-import.ts"

const sample = JSON.parse(readFileSync(new URL("../../contract/firebase-template-sample.json", import.meta.url), "utf8"))
const { template, report } = fromFirebase(sample)
const cond = (name: string) => template.conditions.find((c) => c.name === name)
const param = (key: string) => template.parameters.find((p) => p.key === key)

test("each supported construct maps to the rconfig predicate", () => {
  assert.deepEqual(cond("ios_users")?.predicate, { platforms: ["ios"] })
  assert.deepEqual(cond("modern_android")?.predicate, { platforms: ["android"], min_app_version: "2.4.0", min_build: 412 })
  assert.deepEqual(cond("old_builds")?.predicate, { max_app_version: "1.9.9" })
  assert.deepEqual(cond("gb_in")?.predicate, { countries: ["GB", "IN"] })
  assert.deepEqual(cond("english")?.predicate, { languages: ["en-GB", "en"] })
  assert.deepEqual(cond("rollout_10")?.predicate, { percentile: 10 })
  assert.deepEqual(cond("rollout_band")?.predicate, { percentile: 25 })
  assert.deepEqual(cond("pro_tier")?.predicate, {
    signals: [{ key: "tier", op: "eq", value: "pro" }, { key: "seats", op: "gte", value: 5 }],
  })
  assert.deepEqual(cond("new_installs")?.predicate, { first_open_after: "2026-01-01T00:00:00Z" })
  assert.deepEqual(cond("black_friday")?.predicate, { starts_at: "2026-11-27T00:00:00Z", ends_at: "2026-12-01T00:00:00Z" })
})

test("condition order becomes priority — first wins, as in Firebase", () => {
  assert.equal(cond("ios_users")?.priority, 1)
  assert.equal(cond("modern_android")?.priority, 2)
})

test("unsupported constructs are skipped with a reason, never approximated", () => {
  const skipped = Object.fromEntries(report.skipped_conditions.map((s) => [s.name, s.reason]))
  assert.match(skipped.either, /\|\|/)
  assert.match(skipped.whales, /userProperty/)
  assert.match(skipped.audience, /audiences/)
  assert.match(skipped.one_install, /firebaseInstallationId/)
  assert.match(skipped.rollout_middle, /between 20 and 40/)
  for (const n of ["either", "whales", "audience", "one_install", "rollout_middle"]) assert.equal(cond(n), undefined)
})

test("values become typed; values on skipped conditions are dropped and reported", () => {
  const banner = param("welcome_banner_enabled")!
  assert.equal(banner.type, "boolean")
  assert.equal(banner.default, false)
  assert.deepEqual(banner.values, [{ condition: "ios_users", value: true, priority: 1 }])
  assert.deepEqual(param("max_upload_mb")?.values, [{ condition: "modern_android", value: 200, priority: 2 }])
  assert.deepEqual(param("checkout_layout")?.default, { columns: 1, express: false })
  assert.equal(param("checkout_copy")?.group, "checkout")
  assert.ok(report.dropped_values.some((d) => d.parameter === "welcome_banner_enabled" && d.condition === "whales"))
  assert.ok(report.dropped_values.some((d) => d.parameter === "max_upload_mb" && /useInAppDefault/.test(d.reason)))
})

test("a parameter whose default is the in-app default is not imported (rconfig would override the app)", () => {
  assert.equal(param("hero_copy"), undefined)
  assert.ok(report.skipped_parameters.some((p) => p.key === "hero_copy" && /in-app default/.test(p.reason)))
})

test("the report states that percentage buckets differ", () => {
  assert.ok(report.notes.some((n) => /re-bucket/.test(n)))
})

test("output is an rconfig-template/1 document", () => {
  assert.equal(template.schema, "rconfig-template/1")
  assert.deepEqual(template.configs, [])
})

test("expression parser edge cases", () => {
  assert.deepEqual(parseFirebaseCondition("true"), { predicate: {} })
  assert.deepEqual(parseFirebaseCondition("(device.os == 'ios')"), { predicate: { platforms: ["ios"] } })
  assert.deepEqual(parseFirebaseCondition("app.version.>=('3.0')"), { predicate: { min_app_version: "3.0" } })
  assert.ok("unsupported" in parseFirebaseCondition("app.version.matches(['1.*'])"))
  assert.ok("unsupported" in parseFirebaseCondition("device.os == 'ios' && device.os == 'android'"))
})
