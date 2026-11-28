import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { createServerConfig, type SnapshotSource } from "../src/index.ts"

const vectors = JSON.parse(readFileSync(new URL("../../contract/resolve-vectors.json", import.meta.url), "utf8"))
const snap = (version: number, parameters = vectors.parameters) => ({ version, published_at: "", environment: "prod", parameters, configs: [] })

/** A snapshot source the test controls. */
function source(...answers: (ReturnType<typeof snap> | Error | null)[]): SnapshotSource & { calls: number } {
  const s = {
    calls: 0,
    async fetch() {
      const a = answers[Math.min(s.calls++, answers.length - 1)]
      if (a instanceof Error) throw a
      return a
    },
  }
  return s
}

test("every row of contract/resolve-vectors.json evaluates exactly as SQL does", async () => {
  const rc = createServerConfig({ appId: vectors.app_id, source: source(snap(1)), refreshSeconds: 0 })
  await rc.init()
  for (const c of vectors.cases) assert.deepEqual(rc.evaluate(c.audience).parameters, c.expect, c.name)
  assert.equal(rc.evaluate({ platform: "web" }).version, 1)
})

test("a failed refresh keeps the last good snapshot", async () => {
  const rc = createServerConfig({ appId: vectors.app_id, source: source(snap(1), new Error("offline")), refreshSeconds: 0 })
  await rc.init()
  await rc.refresh()
  assert.equal(rc.evaluate({ platform: "web" }).version, 1)
  assert.equal(rc.evaluate({ platform: "web" }).parameters.greeting, "Hi everyone")
})

test("onUpdate fires only when a new version arrives", async () => {
  const next = vectors.parameters.map((p: { key: string }) => p.key === "greeting" ? { ...p, default_value: "Hey", overrides: [] } : p)
  const rc = createServerConfig({ appId: vectors.app_id, source: source(snap(1), snap(1), snap(2, next)), refreshSeconds: 0 })
  const seen: number[] = []
  rc.onUpdate((v) => seen.push(v))
  await rc.init()
  await rc.refresh()
  await rc.refresh()
  assert.deepEqual(seen, [1, 2])
  assert.equal(rc.evaluate({ platform: "web" }).parameters.greeting, "Hey")
})

test("evaluate before a successful init throws a clear error; an unpublished app is an empty set", async () => {
  const rc = createServerConfig({ appId: vectors.app_id, source: source(null), refreshSeconds: 0 })
  assert.throws(() => rc.evaluate({}), /init/)
  await rc.init()
  assert.deepEqual(rc.evaluate({}).parameters, {})
})
