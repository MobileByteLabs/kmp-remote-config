import type { Audience } from "../../supabase/functions/_shared/condition.ts"
import { resolveSnapshot, type SnapshotParameter } from "../../supabase/functions/_shared/resolve.ts"
import { createApiClient, getPublishedSnapshot } from "../../mcp/src/operations.ts"

export type { Audience }
export type Environment = "dev" | "staging" | "prod"

export type Snapshot = { version: number; published_at: string; environment: string; parameters: unknown[]; configs: unknown[] }

/** Where snapshots come from. The default reads `get_published_snapshot` through v1-admin. */
export type SnapshotSource = { fetch(): Promise<Snapshot | null> }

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
}

export type Evaluation = { version: number | null; parameters: Record<string, unknown> }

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
    /** Values this audience receives right now. Synchronous; no network. */
    evaluate(audience: Audience): Evaluation {
      if (current === undefined) throw new Error("rconfig-server: call init() before evaluate()")
      if (!current) return { version: null, parameters: {} }
      return {
        version: current.version,
        parameters: resolveSnapshot(o.appId, current.parameters as SnapshotParameter[], audience),
      }
    },
    /** Called with the version whenever a new one is loaded (including the first). */
    onUpdate(cb: (version: number) => void) { listeners.push(cb) },
    close() { if (timer) clearInterval(timer); timer = undefined },
  }
}
