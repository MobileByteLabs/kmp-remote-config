import type { Audience } from "../../supabase/functions/_shared/condition.ts"
import { resolveSnapshot, type SnapshotParameter } from "../../supabase/functions/_shared/resolve.ts"
import { applyExperiments, type ExperimentKey, type SnapshotExperiment } from "../../supabase/functions/v1-configs/experiment.ts"
import { createApiClient, getPublishedSnapshot, recordEvents, type ServerEvent } from "../../mcp/src/operations.ts"

export type { Audience, ExperimentKey }
export type Environment = "dev" | "staging" | "prod"

export type Snapshot = {
  version: number
  published_at: string
  environment: string
  parameters: unknown[]
  configs: unknown[]
  /** Running experiments as published (absent before 048). */
  experiments?: SnapshotExperiment[]
  /** Live bandit weights, variant id → weight (absent before 048). */
  allocations?: Record<string, number>
}

/** Where snapshots come from. The default reads `get_published_snapshot` through v1-admin. */
export type SnapshotSource = { fetch(): Promise<Snapshot | null> }

/** Where reported events go. The default is `record_events` through v1-admin (needs the `events` permission). */
export type EventSink = { send(deviceId: string, events: ServerEvent[]): Promise<void> }
export type { ServerEvent }

export type ServerConfigOptions = {
  appId: string
  /** rcp_ access token with `read` on this app. Server-side only — never ship it to a client. */
  token?: string
  environment?: Environment
  /** Background refresh; 0 disables it. Default 60. */
  refreshSeconds?: number
  /** Default: the hosted control plane. */
  functionsUrl?: string
  /** Inject a source (tests, or a cache in front of the API). */
  source?: SnapshotSource
  /** In-code defaults, used when a key is not published or the published value has the wrong type. */
  defaults?: Record<string, unknown>
  /** Inject where reported events go (tests). */
  sink?: EventSink
  /** How often queued exposures and goal events are sent. Default 10; 0 = only on flush(). */
  flushSeconds?: number
}

/** Where a value came from, as on devices: published, your in-code default, or nothing. */
export type ValueSource = "remote" | "default" | "static"
export type Value = { value: unknown; source: ValueSource }

export type Evaluation = {
  version: number | null
  /** Every published value this audience receives, experiments applied. */
  parameters: Record<string, unknown>
  /** Which keys came from which experiment variant — report an exposure for these, as devices do. */
  experimentKeys: ExperimentKey[]
  getValue(key: string): Value
  getString(key: string): string
  getNumber(key: string): number
  getBoolean(key: string): boolean
  getJson<T = unknown>(key: string): T | undefined
}

/**
 * Evaluate rconfig parameters inside a backend, from the PUBLISHED snapshot: one API call at start
 * and one per refresh, then every `evaluate()` is local and synchronous. The resolver is the one
 * v1-configs' contract vectors pin (contract/resolve-vectors.json), so a server and a device given
 * the same audience get the same values.
 *
 * A failed refresh keeps the last good snapshot — a control-plane outage must not change what a
 * running backend serves.
 */
export function createServerConfig(o: ServerConfigOptions) {
  const source: SnapshotSource = o.source ?? (() => {
    if (!o.token) throw new Error("rconfig-server: pass `token` (an rcp_ access token) or a `source`")
    const db = createApiClient(o.functionsUrl ?? "https://gohifhjcvsawcdhcpbkw.supabase.co/functions/v1", o.token)
    return {
      async fetch() {
        const r = await getPublishedSnapshot(db, o.token!, o.appId, o.environment)
        if (r && typeof r === "object" && "error" in r) throw new Error(`rconfig-server: ${r.error}`)
        return r as Snapshot | null
      },
    }
  })()

  const sink: EventSink = o.sink ?? {
    async send(deviceId, events) {
      if (!o.token) throw new Error("rconfig-server: reporting events needs `token` (an rcp_ token with the events permission) or a `sink`")
      const db = createApiClient(o.functionsUrl ?? "https://gohifhjcvsawcdhcpbkw.supabase.co/functions/v1", o.token)
      const r = await recordEvents(db, o.token, o.appId, deviceId, events, o.environment)
      if (r && typeof r === "object" && "error" in r) throw new Error(`rconfig-server: ${r.error}`)
    },
  }
  // Queued per device: record_events takes one device per call. Max 100 events per call.
  const FLUSH_CONCURRENCY = 8
  const queue = new Map<string, ServerEvent[]>()
  let flushTimer: ReturnType<typeof setInterval> | undefined
  const enqueue = (deviceId: string, e: ServerEvent) => {
    const q = queue.get(deviceId) ?? []
    q.push(e)
    queue.set(deviceId, q)
    if (!flushTimer && (o.flushSeconds ?? 10) > 0) {
      flushTimer = setInterval(() => { void flush().catch(() => {}) }, (o.flushSeconds ?? 10) * 1000)
      ;(flushTimer as { unref?: () => void }).unref?.()
    }
  }
  /**
   * Send everything queued, 8 calls at a time (record_events takes one device per call, so a
   * one-at-a-time loop cost a round trip per user). A failed send puts that chunk back for the
   * next flush.
   */
  async function flush(): Promise<void> {
    const jobs: [string, ServerEvent[]][] = []
    for (const [deviceId, events] of queue) {
      for (let i = 0; i < events.length; i += 100) jobs.push([deviceId, events.slice(i, i + 100)])
    }
    queue.clear()
    const failures: unknown[] = []
    const worker = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [deviceId, chunk] = job
        try {
          await sink.send(deviceId, chunk)
        } catch (err) {
          // ponytail: unbounded retry queue; cap it if a long outage ever matters.
          queue.set(deviceId, [...(queue.get(deviceId) ?? []), ...chunk])
          failures.push(err)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(FLUSH_CONCURRENCY, jobs.length) }, worker))
    if (failures.length) throw failures[0]
  }

  let current: Snapshot | null | undefined // undefined = never loaded
  const listeners: ((version: number) => void)[] = []
  let timer: ReturnType<typeof setInterval> | undefined

  async function refresh(): Promise<void> {
    let next: Snapshot | null
    try {
      next = await source.fetch()
    } catch (e) {
      if (current === undefined) throw e // the first load must surface its failure
      return // keep the last good snapshot
    }
    const changed = (next?.version ?? null) !== (current?.version ?? null) || current === undefined
    current = next
    if (changed && next) for (const l of listeners) l(next.version)
  }

  return {
    /** Load the first snapshot, then refresh in the background. Throws if the first load fails. */
    async init() {
      await refresh()
      const every = (o.refreshSeconds ?? 60) * 1000
      if (every > 0 && !timer) {
        timer = setInterval(() => { void refresh() }, every)
        ;(timer as { unref?: () => void }).unref?.() // never keeps a process alive on its own
      }
    },
    refresh,
    /**
     * Values this audience receives right now — overrides, then running experiments, exactly as
     * /v1-configs computes them (server-only parameters included). Synchronous; no network.
     * Pass `device` (a stable user id) for percentage rollouts and experiments.
     */
    evaluate(audience: Audience): Evaluation {
      if (current === undefined) throw new Error("rconfig-server: call init() before evaluate()")
      if (!current) return evaluation(null, {}, [], o.defaults)
      const resolved = resolveSnapshot(o.appId, current.parameters as SnapshotParameter[], audience)
      const { parameters, experimentKeys } = applyExperiments(
        resolved, current.experiments ?? [], audience, allocationsByExperiment(current),
      )
      return evaluation(current.version, parameters, experimentKeys, o.defaults)
    },
    /** Called with the version whenever a new one is loaded (including the first). */
    onUpdate(cb: (version: number) => void) { listeners.push(cb) },
    /**
     * Report that this device was served the experiment values in `evaluation` — one exposure per
     * experiment, first one wins on the server. Call it when the value is actually used. Pass the
     * same device id the app reports with, so app and server exposures merge.
     */
    reportExposure(evaluation: Evaluation, deviceId: string) {
      for (const k of evaluation.experimentKeys) {
        enqueue(deviceId, {
          event_id: crypto.randomUUID(), type: "param_exposure", param_key: k.keys[0],
          experiment_id: k.experiment_id, variant_id: k.variant_id, at: new Date().toISOString(),
        })
      }
    },
    /** Report a goal event (e.g. "purchase"). It converts this device in every running experiment whose goal it is. */
    track(deviceId: string, name: string, params: Record<string, string | number | boolean> = {}) {
      enqueue(deviceId, { event_id: crypto.randomUUID(), type: "custom", name, params, at: new Date().toISOString() })
    },
    flush,
    /** Stop the timers and send what is queued. */
    async close() {
      if (timer) clearInterval(timer)
      if (flushTimer) clearInterval(flushTimer)
      timer = flushTimer = undefined
      if (queue.size) await flush()
    },
  }
}

/** The snapshot's flat variant → weight map, regrouped per experiment as applyExperiments reads it. */
function allocationsByExperiment(s: Snapshot): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {}
  for (const e of s.experiments ?? []) {
    for (const v of e.variants) {
      const w = s.allocations?.[v.id]
      if (w !== undefined) (out[e.id] ??= {})[v.id] = w
    }
  }
  return out
}

const typeOf = (v: unknown) => Array.isArray(v) ? "json" : v === null ? "null" : typeof v === "object" ? "json" : typeof v

function evaluation(
  version: number | null,
  parameters: Record<string, unknown>,
  experimentKeys: ExperimentKey[],
  defaults: Record<string, unknown> = {},
): Evaluation {
  // A published value of the wrong type falls back to the default rather than surprising the caller.
  const getValue = (key: string, want?: string): Value => {
    if (key in parameters && (want === undefined || typeOf(parameters[key]) === want)) return { value: parameters[key], source: "remote" }
    if (key in defaults) return { value: defaults[key], source: "default" }
    return { value: undefined, source: "static" }
  }
  return {
    version, parameters, experimentKeys,
    getValue: (k) => getValue(k),
    getString: (k) => { const v = getValue(k, "string").value; return typeof v === "string" ? v : "" },
    getNumber: (k) => { const v = getValue(k, "number").value; return typeof v === "number" ? v : 0 },
    getBoolean: (k) => getValue(k, "boolean").value === true,
    getJson: <T>(k: string) => getValue(k, "json").value as T | undefined,
  }
}
