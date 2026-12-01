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

const exp = (mode = "split") => ({
  id: "e1", name: "Copy", mode, traffic_percent: 100, goal_event: "purchase", condition: null,
  variants: [
    { id: "v-control", name: "control", is_control: true, weight: 5000, values: { greeting: "Hi everyone" } },
    { id: "v-b", name: "b", is_control: false, weight: 5000, values: { greeting: "Yo" } },
  ],
})

test("running experiments apply exactly as /v1-configs applies them, with exposure keys", async () => {
  const { applyExperiments } = await import("../../supabase/functions/v1-configs/experiment.ts")
  const s = { ...snap(1), experiments: [exp()] }
  const rc = createServerConfig({ appId: vectors.app_id, source: source(s), refreshSeconds: 0 })
  const plain = createServerConfig({ appId: vectors.app_id, source: source(snap(1)), refreshSeconds: 0 })
  await rc.init()
  await plain.init()
  for (const device of ["u-1", "u-2", "u-3", "u-4", "u-5", "u-6"]) {
    const audience = { platform: "web", device }
    const mine = rc.evaluate(audience)
    const base = plain.evaluate(audience).parameters
    const theirs = applyExperiments(base, s.experiments, audience)
    assert.deepEqual(mine.parameters, theirs.parameters, device)
    assert.deepEqual(mine.experimentKeys, theirs.experimentKeys, device)
    assert.equal(mine.experimentKeys[0]?.keys[0], "greeting")
  }
  assert.deepEqual(rc.evaluate({ platform: "web" }).experimentKeys, [])
})

test("live bandit weights steer assignment", async () => {
  const s = { ...snap(1), experiments: [exp("bandit")], allocations: { "v-control": 0, "v-b": 10000 } }
  const rc = createServerConfig({ appId: vectors.app_id, source: source(s), refreshSeconds: 0 })
  await rc.init()
  for (const device of ["a", "b", "c", "d", "e"]) assert.equal(rc.evaluate({ device }).parameters.greeting, "Yo")
})

test("server-only parameters are evaluated (the device path never serves them)", async () => {
  const params = [...vectors.parameters, { key: "llm_prompt", type: "string", default_value: "You are terse.", server_only: true, overrides: [] }]
  const rc = createServerConfig({ appId: vectors.app_id, source: source(snap(1, params)), refreshSeconds: 0 })
  await rc.init()
  assert.equal(rc.evaluate({ platform: "web" }).getString("llm_prompt"), "You are terse.")
})

test("typed getters report a source and fall back to in-code defaults", async () => {
  const rc = createServerConfig({
    appId: vectors.app_id, source: source(snap(1)), refreshSeconds: 0,
    defaults: { greeting: "Hello", max_upload_mb: 7, missing_flag: true },
  })
  await rc.init()
  const e = rc.evaluate({ platform: "web" })
  assert.deepEqual(e.getValue("greeting"), { value: "Hi everyone", source: "remote" })
  assert.equal(e.getNumber("max_upload_mb"), 50)
  assert.equal(e.getBoolean("new_search") === true || e.getBoolean("new_search") === false, true)
  assert.deepEqual(e.getValue("missing_flag"), { value: true, source: "default" })
  assert.deepEqual(e.getValue("nope"), { value: undefined, source: "static" })
  assert.equal(e.getString("max_upload_mb"), "") // wrong type, no default → empty, never a number
  assert.deepEqual(e.getJson("sale_banner"), { show: false })
  const empty = createServerConfig({ appId: vectors.app_id, source: source(null), refreshSeconds: 0, defaults: { greeting: "Hello" } })
  await empty.init()
  assert.deepEqual(empty.evaluate({}).getValue("greeting"), { value: "Hello", source: "default" })
})

/** A sink the test controls: records each send, optionally failing the first. */
function sink(failFirst = false) {
  const sent: { device: string; events: { type: string; [k: string]: unknown }[] }[] = []
  let fail = failFirst
  return {
    sent,
    async send(device: string, events: { type: string }[]) {
      if (fail) { fail = false; throw new Error("offline") }
      sent.push({ device, events: events as never })
    },
  }
}

test("reportExposure sends one exposure per experiment the evaluation used; track sends the goal", async () => {
  const s = sink()
  const rc = createServerConfig({ appId: vectors.app_id, source: source({ ...snap(1), experiments: [exp()] }), refreshSeconds: 0, sink: s, flushSeconds: 0 })
  await rc.init()
  const e = rc.evaluate({ device: "user-7" })
  rc.reportExposure(e, "user-7")
  rc.track("user-7", "purchase", { plan: "pro" })
  rc.reportExposure(rc.evaluate({}), "anon") // no device in the audience → not enrolled → nothing to report
  await rc.flush()
  assert.equal(s.sent.length, 1)
  assert.equal(s.sent[0].device, "user-7")
  const [exposure, goal] = s.sent[0].events
  assert.equal(exposure.type, "param_exposure")
  assert.equal(exposure.experiment_id, "e1")
  assert.equal(exposure.variant_id, e.experimentKeys[0].variant_id)
  assert.equal(exposure.param_key, "greeting")
  assert.deepEqual([goal.type, goal.name, goal.params], ["custom", "purchase", { plan: "pro" }])
  assert.notEqual(exposure.event_id, goal.event_id)
})

test("events are batched per device, at most 100 a call, and a failed send is retried on the next flush", async () => {
  const s = sink(true)
  const rc = createServerConfig({ appId: vectors.app_id, source: source(snap(1)), refreshSeconds: 0, sink: s, flushSeconds: 0 })
  await rc.init()
  for (let i = 0; i < 150; i++) rc.track("a", "tap")
  rc.track("b", "tap")
  await assert.rejects(rc.flush(), /offline/)
  await rc.flush()
  assert.deepEqual(s.sent.map((x) => [x.device, x.events.length]).sort(), [["a", 100], ["a", 50], ["b", 1]].sort())
  await rc.flush()
  assert.equal(s.sent.length, 3) // nothing left
})

test("flush sends devices in parallel, never more than 8 calls at once", async () => {
  let open = 0, peak = 0
  const s = { async send() { peak = Math.max(peak, ++open); await new Promise((r) => setTimeout(r, 5)); open-- } }
  const rc = createServerConfig({ appId: vectors.app_id, source: source(snap(1)), refreshSeconds: 0, sink: s, flushSeconds: 0 })
  await rc.init()
  for (let i = 0; i < 40; i++) rc.track(`user-${i}`, "tap")
  await rc.flush()
  assert.equal(peak, 8)
})
