import { parseArgs } from "node:util"
import * as ops from "../../mcp/src/operations.ts"
import type { ApiClient, Env } from "../../mcp/src/operations.ts"
import { fromFirebase, type RcTemplate } from "../../mcp/src/firebase-import.ts"
import { integrateProject } from "../../mcp/src/integrate-io.ts"

/** Everything the CLI touches outside itself — injected so the tests need no network or disk. */
export type Deps = {
  client: (token: string) => ApiClient
  token: () => string | undefined
  out: (s: string) => void
  err: (s: string) => void
  readFile: (path: string) => string
  writeFile: (path: string, s: string) => void
  /** The project directory `init` integrates; defaults to process.cwd() in main.ts. */
  cwd?: () => string
}

export const USAGE = `Usage: rconfig <command> [options]

  init [--key rck_…] [--package id] [--name n] [--dry-run]
                               wire the SDK into the project in this directory (with an rcp_
                               token instead of --key it creates the product, key and a sample)
  apps list
  params list|set|delete       params set <key> <value> --type string|boolean|number|json [--group g]
                               [--server-only | --no-server-only]  backend-only: never sent to apps
  conditions list|set|delete   conditions set <name> --predicate '<json>' [--priority n]
  overrides set|delete         overrides set <param-key> <condition-name> <value> [--priority n]
  publish [--message text]     ship the drafts as a new version
  rollback <version>           publish an earlier version again
  versions                     published versions, newest first
  snapshot                     the published version: what devices receive, plus server-only values
  export [-o file]             drafts as an rconfig-template/1 document
  import <file> [--firebase] [--mode merge|replace] [--dry-run]

Options: --app <id|slug>  --env dev|staging|prod (default prod)  --json
Auth:    RCONFIG_TOKEN, else ~/.config/rconfig/credentials (rconfig login). An rcp_ access token —
         from the dashboard: Account → Access Tokens.

Every change is a DRAFT until 'rconfig publish'. Exit codes: 0 ok · 1 refused by the server · 2 usage.`

class Usage extends Error {}
class Refused extends Error {}

/** Unwrap an operation result: data, or throw the server's refusal. */
function ok<T>(r: T | { error: string }): T {
  if (r && typeof r === "object" && "error" in (r as object)) throw new Refused((r as { error: string }).error)
  return r as T
}

/** Parse a CLI value into the parameter's type; a mismatch is a usage error, caught before any write. */
function typed(raw: string, type: string): unknown {
  if (type === "string") return raw
  if (type === "boolean") {
    if (raw !== "true" && raw !== "false") throw new Usage(`"${raw}" is not a boolean (true | false)`)
    return raw === "true"
  }
  if (type === "number") {
    const n = Number(raw)
    if (raw.trim() === "" || !Number.isFinite(n)) throw new Usage(`"${raw}" is not a number`)
    return n
  }
  if (type === "json") {
    try { return JSON.parse(raw) } catch { throw new Usage(`"${raw}" is not valid JSON`) }
  }
  throw new Usage(`--type must be string, boolean, number or json`)
}

export async function run(argv: string[], d: Deps): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv, allowPositionals: true, strict: true,
      options: {
        app: { type: "string" }, env: { type: "string" }, json: { type: "boolean" },
        type: { type: "string" }, group: { type: "string" }, description: { type: "string" },
        // Two flags rather than allowNegative, which needs Node 22.4 (engines says 20).
        "server-only": { type: "boolean" }, "no-server-only": { type: "boolean" },
        predicate: { type: "string" }, priority: { type: "string" }, cascade: { type: "boolean" },
        message: { type: "string" }, output: { type: "string", short: "o" },
        firebase: { type: "boolean" }, mode: { type: "string" }, "dry-run": { type: "boolean" },
        key: { type: "string" }, package: { type: "string" }, name: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    })
  } catch (e) {
    d.err(`${(e as Error).message}\n\n${USAGE}`)
    return 2
  }
  const { values: o, positionals: [cmd, ...rest] } = parsed
  if (!cmd || o.help) { d.err(USAGE); return o.help ? 0 : 2 }

  const show = (v: unknown, human?: () => string) => d.out(o.json || !human ? JSON.stringify(v, null, 2) : human())

  if (cmd === "init") {
    try {
      const token = d.token()
      const r = await integrateProject({
        dir: d.cwd?.() ?? ".", key: o.key, packageName: o.package, name: o.name, dryRun: o["dry-run"],
        token: token && /^rcp_/.test(token) ? token : undefined,
        db: token && /^rcp_/.test(token) ? d.client(token) : undefined,
      })
      if (o.json) show({ type: r.plan.detection.type, app_id: r.appId, key: r.key, written: r.written, next: r.plan.nextSteps })
      else d.out(`${o["dry-run"] ? "Dry run — nothing written.\n\n" : ""}${r.summary}${r.written.length ? `\n\nWrote ${r.written.length} file(s).` : ""}`)
      return 0
    } catch (e) {
      d.err(`rconfig init: ${(e as Error).message}`)
      return /key|token|project|package/.test((e as Error).message) ? 2 : 1
    }
  }

  try {
    const env = o.env as Env | undefined
    if (env && !["dev", "staging", "prod"].includes(env)) throw new Usage("--env must be dev, staging or prod")
    const token = d.token()
    if (!token) throw new Usage("no access token: set RCONFIG_TOKEN or run 'rconfig login'")
    if (/^rck_/.test(token)) {
      throw new Usage("that is a publishable key (rck_…), which is PUBLIC and belongs in your app's source. " +
        "Authenticate with an access token (rcp_…) from Account → Access Tokens.")
    }
    const db = d.client(token)

    const appId = async (): Promise<string> => {
      if (!o.app) throw new Usage("--app <id|slug> is required")
      if (/^[0-9a-f-]{36}$/i.test(o.app)) return o.app
      const apps = ok(await ops.listApps(db, token)) as { id: string; slug: string }[]
      const hit = apps.find((a) => a.slug === o.app)
      if (!hit) throw new Usage(`no app with slug "${o.app}" in this token's scope`)
      return hit.id
    }
    const paramByKey = async (app: string, key: string) =>
      (ok(await ops.listParameters(db, token, app, env)) as { id: string; key: string }[]).find((p) => p.key === key)
    const conditionByName = async (app: string, name: string) =>
      (ok(await ops.listConditions(db, token, app, env)) as { id: string; name: string }[]).find((c) => c.name === name)
    const need = (v: string | undefined, what: string) => { if (v === undefined) throw new Usage(`missing ${what}`); return v }
    const sub = rest[0]
    const serverOnly = o["server-only"] ? { server_only: true } : o["no-server-only"] ? { server_only: false } : {}

    switch (cmd) {
      case "apps": {
        if (sub !== "list") throw new Usage("apps list")
        const apps = ok(await ops.listApps(db, token)) as { id: string; slug: string; display_name: string }[]
        show(apps, () => apps.map((a) => `${a.slug.padEnd(28)} ${a.id}  ${a.display_name}`).join("\n"))
        return 0
      }
      case "params": {
        const app = await appId()
        if (sub === "list") {
          const ps = ok(await ops.listParameters(db, token, app, env)) as { key: string; type: string; default_value: unknown; override_count: number; server_only?: boolean }[]
          show(ps, () => ps.map((p) => `${p.key.padEnd(28)} ${p.type.padEnd(8)} ${JSON.stringify(p.default_value)}${p.override_count ? `  (+${p.override_count} overrides)` : ""}${p.server_only ? "  [server only]" : ""}`).join("\n") || "(no parameters)")
          return 0
        }
        const key = need(rest[1], "<key>")
        if (sub === "delete") {
          const p = await paramByKey(app, key)
          if (!p) throw new Refused(`no parameter "${key}"`)
          show(ok(await ops.deleteParameter(db, token, p.id)), () => `deleted ${key} (draft — publish to ship)`)
          return 0
        }
        if (sub !== "set") throw new Usage("params list|set|delete")
        const raw = need(rest[2], "<value>")
        const existing = await paramByKey(app, key)
        const type = o.type ?? (existing ? undefined : "string")
        const value = typed(raw, type ?? (existing as { type?: string } | undefined)?.type ?? "string")
        if (existing) {
          ok(await ops.updateParameter(db, token, existing.id, {
            default_value: value, ...(o.type ? { type: o.type } : {}),
            ...(o.group !== undefined ? { group: o.group } : {}), ...(o.description !== undefined ? { description: o.description } : {}),
            ...serverOnly,
          }))
          d.out(`updated ${key} (draft — publish to ship)`)
        } else {
          ok(await ops.createParameter(db, token, app, {
            key, type: type!, default_value: value,
            ...(o.group ? { group: o.group } : {}), ...(o.description ? { description: o.description } : {}),
            ...serverOnly,
          }, env))
          d.out(`created ${key} (draft — publish to ship)`)
        }
        return 0
      }
      case "conditions": {
        const app = await appId()
        if (sub === "list") {
          const cs = ok(await ops.listConditions(db, token, app, env)) as { name: string; priority: number; predicate: unknown; used_by: number }[]
          show(cs, () => cs.map((c) => `${String(c.priority ?? "-").padStart(4)}  ${c.name.padEnd(24)} ${JSON.stringify(c.predicate)}  used by ${c.used_by}`).join("\n") || "(no conditions)")
          return 0
        }
        const name = need(rest[1], "<name>")
        const existing = await conditionByName(app, name)
        if (sub === "delete") {
          if (!existing) throw new Refused(`no condition "${name}"`)
          show(ok(await ops.deleteCondition(db, token, existing.id, o.cascade ?? false)), () => `deleted ${name}`)
          return 0
        }
        if (sub !== "set") throw new Usage("conditions list|set|delete")
        let predicate: unknown
        if (o.predicate !== undefined) {
          try { predicate = JSON.parse(o.predicate) } catch { throw new Usage("--predicate must be JSON, e.g. '{\"platforms\":[\"ios\"]}'") }
        }
        const priority = o.priority !== undefined ? Number(o.priority) : undefined
        if (priority !== undefined && !Number.isInteger(priority)) throw new Usage("--priority must be an integer")
        if (existing) {
          ok(await ops.updateCondition(db, token, existing.id, { ...(predicate ? { predicate } : {}), ...(priority !== undefined ? { priority } : {}) }))
          d.out(`updated condition ${name}`)
        } else {
          ok(await ops.createCondition(db, token, app, { name, predicate: predicate ?? {}, ...(priority !== undefined ? { priority } : {}) }, env))
          d.out(`created condition ${name}`)
        }
        return 0
      }
      case "overrides": {
        const app = await appId()
        const key = need(rest[1], "<param-key>"), cname = need(rest[2], "<condition-name>")
        const p = await paramByKey(app, key) as { id: string; type: string } | undefined
        const c = await conditionByName(app, cname)
        if (!p) throw new Refused(`no parameter "${key}"`)
        if (!c) throw new Refused(`no condition "${cname}"`)
        if (sub === "delete") {
          ok(await ops.deleteOverride(db, token, { parameter_id: p.id, condition_id: c.id }))
          d.out(`removed ${cname} from ${key}`)
          return 0
        }
        if (sub !== "set") throw new Usage("overrides set|delete")
        const value = typed(need(rest[3], "<value>"), p.type)
        const priority = o.priority !== undefined ? Number(o.priority) : undefined
        const updated = await ops.updateOverride(db, token, { parameter_id: p.id, condition_id: c.id, value, ...(priority !== undefined ? { priority } : {}) })
        if (updated && typeof updated === "object" && "error" in updated) {
          ok(await ops.addOverride(db, token, { parameter_id: p.id, condition_id: c.id, value, ...(priority !== undefined ? { priority } : {}) }))
        }
        d.out(`${key} → ${JSON.stringify(value)} when ${cname} (draft — publish to ship)`)
        return 0
      }
      case "publish": {
        const r = ok(await ops.publish(db, token, await appId(), env, o.message)) as { version: number }
        show(r, () => `published v${r.version}${env ? ` (${env})` : ""}`)
        return 0
      }
      case "rollback": {
        const v = Number(need(sub, "<version>"))
        if (!Number.isInteger(v) || v < 1) throw new Usage("rollback <version> — a positive integer")
        const r = ok(await ops.rollback(db, token, await appId(), v, env)) as { version: number }
        show(r, () => `rolled back: v${r.version} now carries v${v}'s content`)
        return 0
      }
      case "versions": {
        const vs = ok(await ops.listVersions(db, token, await appId(), env)) as { version: number; published_at: string; rolled_back_from: number | null }[]
        show(vs, () => vs.map((v) => `v${v.version}  ${v.published_at}${v.rolled_back_from ? `  (rollback of v${v.rolled_back_from})` : ""}`).join("\n") || "(never published)")
        return 0
      }
      case "snapshot": {
        show(ok(await ops.getPublishedSnapshot(db, token, await appId(), env)))
        return 0
      }
      case "export": {
        const tpl = ok(await ops.exportTemplate(db, token, await appId(), env))
        const text = JSON.stringify(tpl, null, 2) + "\n"
        if (o.output) { d.writeFile(o.output, text); d.err(`wrote ${o.output}`) } else d.out(text.trimEnd())
        return 0
      }
      case "import": {
        const file = need(sub, "<file>")
        const mode = (o.mode ?? "merge") as "merge" | "replace"
        if (!["merge", "replace"].includes(mode)) throw new Usage("--mode must be merge or replace")
        let doc: unknown
        try { doc = JSON.parse(d.readFile(file)) } catch (e) { throw new Usage(`cannot read ${file}: ${(e as Error).message}`) }
        const app = await appId()
        const dry = o["dry-run"] ?? false
        const conv = o.firebase ? fromFirebase(doc as Parameters<typeof fromFirebase>[0]) : { template: doc as RcTemplate, report: null }
        const counts = ok(await ops.importTemplate(db, token, app, conv.template, { mode, dry_run: dry, env }))
        show({ counts, report: conv.report }, () => {
          const lines = [`${dry ? "dry run — nothing written: would" : "imported as drafts:"} create ${counts.create}, update ${counts.update}, delete ${counts.delete}`]
          if (counts.configs_not_imported) lines.push(`(${counts.configs_not_imported} config(s) in the file were not imported)`)
          const r = conv.report
          if (r) {
            for (const s of r.skipped_conditions) lines.push(`skipped condition ${s.name}: ${s.reason}`)
            for (const s of r.skipped_parameters) lines.push(`skipped parameter ${s.key}: ${s.reason}`)
            for (const v of r.dropped_values) lines.push(`dropped ${v.parameter} @ ${v.condition}: ${v.reason}`)
            lines.push(...r.notes.map((n) => `note: ${n}`))
          }
          if (!dry) lines.push("Nothing reaches a device until 'rconfig publish'.")
          return lines.join("\n")
        })
        return 0
      }
      default:
        throw new Usage(`unknown command "${cmd}"`)
    }
  } catch (e) {
    if (e instanceof Usage) { d.err(`${e.message}\n\n${USAGE}`); return 2 }
    d.err(`rconfig: ${(e as Error).message}`)
    return 1
  }
}
