/**
 * Firebase Remote Config template → rconfig template (rconfig-firebase-parity / 09 T2).
 *
 * Converts what maps EXACTLY and reports everything else. A condition that cannot be expressed is
 * skipped with a reason — never approximated, because an approximated audience silently ships a
 * value to the wrong users. Values that pointed at a skipped condition are dropped (the parameter
 * keeps its default for those users) and listed in the report.
 */

export type Predicate = Record<string, unknown>
export type RcCondition = { name: string; predicate: Predicate; priority: number }
export type RcValue = { condition: string; value: unknown; priority: number }
export type RcParameter = {
  key: string; type: "string" | "boolean" | "number" | "json"
  description: string | null; group: string | null; default: unknown; values: RcValue[]
}
export type RcTemplate = { schema: "rconfig-template/1"; parameters: RcParameter[]; conditions: RcCondition[]; configs: unknown[] }
export type ImportReport = {
  skipped_conditions: { name: string; expression: string; reason: string }[]
  skipped_parameters: { key: string; reason: string }[]
  dropped_values: { parameter: string; condition: string; reason: string }[]
  notes: string[]
}

type FbValue = { value?: string; useInAppDefault?: boolean }
type FbParameter = { defaultValue?: FbValue; conditionalValues?: Record<string, FbValue>; description?: string; valueType?: string }
type FbTemplate = {
  conditions?: { name: string; expression: string }[]
  parameters?: Record<string, FbParameter>
  parameterGroups?: Record<string, { parameters?: Record<string, FbParameter> }>
}

const UNSUPPORTED: [RegExp, string][] = [
  [/app\.userProperty/, "app.userProperty (Google Analytics user properties) has no rconfig equivalent"],
  [/app\.audiences/, "app.audiences (Google Analytics audiences) has no rconfig equivalent"],
  [/app\.firebaseInstallationId/, "app.firebaseInstallationId targets single installs; rconfig has no per-install allow-list"],
  [/device\.prefers/, "device.prefers has no rconfig equivalent"],
  [/app\.id\b/, "app.id selects a Firebase app; an rconfig app is one product, so the term has no meaning here"],
]

const OPS: Record<string, string> = { "==": "eq", "!=": "ne", ">": "gt", ">=": "gte", "<": "lt", "<=": "lte" }
const str = String.raw`'([^']*)'`
const list = String.raw`\[([^\]]*)\]`
const items = (s: string) => [...s.matchAll(/'([^']*)'/g)].map((m) => m[1])
const iso = (s: string) => (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + "Z")
const literal = (raw: string): unknown => {
  const t = raw.trim()
  const q = t.match(/^'([^']*)'$/)
  if (q) return q[1]
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t)
  if (t === "true" || t === "false") return t === "true"
  return t
}

/** One `&&`-joined Firebase condition → an rconfig predicate, or the reason it cannot be one. */
export function parseFirebaseCondition(expression: string): { predicate: Predicate } | { unsupported: string } {
  let e = expression.trim()
  while (e.startsWith("(") && e.endsWith(")")) e = e.slice(1, -1).trim()
  for (const [re, why] of UNSUPPORTED) if (re.test(e)) return { unsupported: why }
  if (e.includes("||")) return { unsupported: "|| (OR) — an rconfig condition is a conjunction; split it into one condition per branch" }
  if (e === "true" || e === "") return { predicate: {} }

  const p: Predicate = {}
  const set = (k: string, v: unknown): string | null => {
    if (k in p) return `two terms both set ${k}; the conjunction cannot be expressed as one value`
    p[k] = v
    return null
  }
  for (const rawTerm of e.split("&&")) {
    let t = rawTerm.trim()
    while (t.startsWith("(") && t.endsWith(")")) t = t.slice(1, -1).trim()
    let m: RegExpMatchArray | null
    let clash: string | null = null
    if ((m = t.match(new RegExp(String.raw`^device\.os\s*==\s*${str}$`)))) clash = set("platforms", [m[1]])
    else if ((m = t.match(new RegExp(String.raw`^device\.os\s+in\s+${list}$`)))) clash = set("platforms", items(m[1]))
    else if ((m = t.match(/^app\.(version|build)\.(>=|<=)\(\s*\[?\s*'([^']*)'\s*\]?\s*\)$/))) {
      const [, what, op, v] = m
      if (what === "version") clash = set(op === ">=" ? "min_app_version" : "max_app_version", v)
      else if (/^\d+$/.test(v)) clash = set(op === ">=" ? "min_build" : "max_build", Number(v))
      else return { unsupported: `app.build compares a number; got '${v}'` }
    } else if ((m = t.match(new RegExp(String.raw`^device\.country\s+in\s+${list}$`)))) clash = set("countries", items(m[1]).map((c) => c.toUpperCase()))
    else if ((m = t.match(new RegExp(String.raw`^device\.language\s+in\s+${list}$`)))) clash = set("languages", items(m[1]))
    else if ((m = t.match(/^percent(?:\('[^']*'\))?\s*(<=|<)\s*(\d+(?:\.\d+)?)$/))) clash = set("percentile", Number(m[2]))
    else if ((m = t.match(/^percent(?:\('[^']*'\))?\s+between\s+(\d+(?:\.\d+)?)\s+and\s+(\d+(?:\.\d+)?)$/))) {
      if (Number(m[1]) !== 0) {
        return { unsupported: `percent between ${m[1]} and ${m[2]} — rconfig percentiles start at 0; only "between 0 and n" maps` }
      }
      clash = set("percentile", Number(m[2]))
    } else if ((m = t.match(/^app\.customSignal\['([^']+)'\]\s*(==|!=|>=|<=|>|<)\s*(.+)$/))) {
      const signals = (p.signals as unknown[] | undefined) ?? []
      signals.push({ key: m[1], op: OPS[m[2]], value: literal(m[3]) })
      p.signals = signals
    } else if ((m = t.match(new RegExp(String.raw`^app\.customSignal\['([^']+)'\]\s+in\s+${list}$`)))) {
      const signals = (p.signals as unknown[] | undefined) ?? []
      signals.push({ key: m[1], op: "in", value: items(m[2]) })
      p.signals = signals
    } else if ((m = t.match(/^app\.firstOpenTimestamp\s*(>=|>|<=|<)\s*\(\s*'([^']*)'\s*\)$/))) {
      clash = set(m[1].startsWith(">") ? "first_open_after" : "first_open_before", iso(m[2]))
    } else if ((m = t.match(/^dateTime\s*(>=|>|<=|<)\s*dateTime\(\s*'([^']*)'(?:\s*,\s*'([^']*)')?\s*\)$/))) {
      if (m[3] && m[3] !== "UTC") return { unsupported: `dateTime with time zone '${m[3]}' — write it in UTC` }
      clash = set(m[1].startsWith(">") ? "starts_at" : "ends_at", iso(m[2]))
    } else {
      return { unsupported: `no rconfig equivalent for: ${t}` }
    }
    if (clash) return { unsupported: clash }
  }
  return { predicate: p }
}

const TYPES: Record<string, RcParameter["type"]> = { STRING: "string", BOOLEAN: "boolean", NUMBER: "number", JSON: "json" }

function typed(v: string, type: RcParameter["type"]): unknown {
  if (type === "boolean") return v === "true"
  if (type === "number") return Number(v)
  if (type === "json") return JSON.parse(v)
  return v
}

/** Convert a whole Firebase template (the REST `remoteConfig` document or a console export). */
export function fromFirebase(fb: FbTemplate): { template: RcTemplate; report: ImportReport } {
  const report: ImportReport = {
    skipped_conditions: [], skipped_parameters: [], dropped_values: [],
    notes: [
      "Percentage conditions use rconfig's own bucketing (seeded per app and key), so devices are re-bucketed: " +
        "the same 10% of users is not the same 10% Firebase chose.",
    ],
  }
  const conditions: RcCondition[] = []
  const skipped = new Map<string, string>()
  ;(fb.conditions ?? []).forEach((c, i) => {
    const r = parseFirebaseCondition(c.expression)
    if ("unsupported" in r) {
      skipped.set(c.name, r.unsupported)
      report.skipped_conditions.push({ name: c.name, expression: c.expression, reason: r.unsupported })
    } else {
      conditions.push({ name: c.name, predicate: r.predicate, priority: i + 1 })
    }
  })
  const priorityOf = new Map(conditions.map((c) => [c.name, c.priority]))

  const all: [string, FbParameter, string | null][] = [
    ...Object.entries(fb.parameters ?? {}).map(([k, v]) => [k, v, null] as [string, FbParameter, null]),
    ...Object.entries(fb.parameterGroups ?? {}).flatMap(([g, grp]) =>
      Object.entries(grp.parameters ?? {}).map(([k, v]) => [k, v, g] as [string, FbParameter, string])),
  ]
  const parameters: RcParameter[] = []
  for (const [key, fp, group] of all) {
    const type = TYPES[fp.valueType ?? "STRING"] ?? "string"
    if (fp.defaultValue?.useInAppDefault || fp.defaultValue?.value === undefined) {
      const n = Object.keys(fp.conditionalValues ?? {}).length
      report.skipped_parameters.push({
        key,
        reason: "its default is the in-app default; rconfig serves a key only with a server default, and inventing one " +
          `would override the app's bundled value${n ? ` (its ${n} conditional value(s) were not imported)` : ""}`,
      })
      continue
    }
    const values: RcValue[] = []
    for (const [cname, cv] of Object.entries(fp.conditionalValues ?? {})) {
      if (skipped.has(cname)) {
        report.dropped_values.push({ parameter: key, condition: cname, reason: `condition skipped: ${skipped.get(cname)}` })
      } else if (cv.useInAppDefault || cv.value === undefined) {
        report.dropped_values.push({ parameter: key, condition: cname, reason: "useInAppDefault — these users keep the server default instead" })
      } else if (priorityOf.has(cname)) {
        values.push({ condition: cname, value: typed(cv.value, type), priority: priorityOf.get(cname)! })
      }
    }
    values.sort((a, b) => a.priority - b.priority)
    parameters.push({ key, type, description: fp.description ?? null, group, default: typed(fp.defaultValue.value, type), values })
  }
  parameters.sort((a, b) => a.key.localeCompare(b.key))
  return { template: { schema: "rconfig-template/1", parameters, conditions, configs: [] }, report }
}
