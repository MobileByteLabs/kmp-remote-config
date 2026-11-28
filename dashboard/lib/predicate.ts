/**
 * A condition's predicate — the object SQL `condition_matches` (migration 027) evaluates. Key names
 * must match `contract/condition-vectors.json`, the truth table both evaluators are tested against.
 */
export type SignalOp = "eq" | "ne" | "in" | "gt" | "gte" | "lt" | "lte" | "contains"
export type Signal = { key: string; op: SignalOp; value: unknown }

export type Predicate = {
  platforms?: string[]
  screens?: string[]
  min_app_version?: string | null
  max_app_version?: string | null
  min_build?: number
  max_build?: number
  min_os_version?: string
  max_os_version?: string
  countries?: string[]
  languages?: string[]
  signals?: Signal[]
  first_open_after?: string
  first_open_before?: string
  starts_at?: string
  ends_at?: string
  percentile?: number
}

export const SIGNAL_OPS: { op: SignalOp; label: string }[] = [
  { op: "eq", label: "=" }, { op: "ne", label: "≠" }, { op: "in", label: "is one of" },
  { op: "gt", label: ">" }, { op: "gte", label: "≥" }, { op: "lt", label: "<" }, { op: "lte", label: "≤" },
  { op: "contains", label: "contains" },
]

/** What the condition form edits: raw strings, converted once by [toPredicate]. */
export type ConditionInput = {
  name: string
  platforms: string[]
  screens: string[]
  min_app_version: string | null
  max_app_version: string | null
  priority: number
  min_build: string
  max_build: string
  min_os_version: string
  max_os_version: string
  countries: string          // comma-separated ISO-3166 alpha-2
  languages: string          // comma-separated BCP-47 (en, pt-BR)
  signals: { key: string; op: SignalOp; value: string }[]
  first_open_after: string   // <input type="date">
  first_open_before: string
  starts_at: string          // <input type="datetime-local">
  ends_at: string
  percentile: string
}

export function emptyConditionInput(): ConditionInput {
  return {
    name: "", platforms: [], screens: [], min_app_version: null, max_app_version: null, priority: 100,
    min_build: "", max_build: "", min_os_version: "", max_os_version: "", countries: "", languages: "",
    signals: [], first_open_after: "", first_open_before: "", starts_at: "", ends_at: "", percentile: "",
  }
}

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean)

/**
 * A signal value keeps its type, because `level gte 10` must compare numbers and `beta eq true`
 * a boolean. `contains` always compares text; `in` takes a comma list.
 */
export function parseSignalValue(op: SignalOp, raw: string): unknown {
  if (op === "in") return list(raw).map((v) => parseSignalValue("eq", v))
  if (op === "contains") return raw
  const t = raw.trim()
  if (t === "true" || t === "false") return t === "true"
  if (t !== "" && Number.isFinite(Number(t))) return Number(t)
  return raw
}

/**
 * Only keys the operator actually constrained are written. An empty array and an absent key mean
 * the same thing to `condition_matches` — "no constraint" — but storing `{"platforms":[]}` makes
 * the predicate read as if a rule exists. Omitting keeps the stored object a truthful description.
 */
export function toPredicate(input: ConditionInput): Predicate {
  const p: Predicate = {}
  if (input.platforms.length) p.platforms = input.platforms
  if (input.screens.length) p.screens = input.screens
  if (input.min_app_version) p.min_app_version = input.min_app_version
  if (input.max_app_version) p.max_app_version = input.max_app_version
  if (input.min_build.trim()) p.min_build = Number(input.min_build)
  if (input.max_build.trim()) p.max_build = Number(input.max_build)
  if (input.min_os_version.trim()) p.min_os_version = input.min_os_version.trim()
  if (input.max_os_version.trim()) p.max_os_version = input.max_os_version.trim()
  const countries = list(input.countries).map((c) => c.toUpperCase())
  if (countries.length) p.countries = countries
  const languages = list(input.languages)
  if (languages.length) p.languages = languages
  const signals = input.signals
    .filter((s) => s.key.trim())
    .map((s) => ({ key: s.key.trim(), op: s.op, value: parseSignalValue(s.op, s.value) }))
  if (signals.length) p.signals = signals
  // Date inputs are the operator's local time; stored as UTC ISO so every evaluator agrees.
  if (input.first_open_after) p.first_open_after = new Date(input.first_open_after).toISOString()
  if (input.first_open_before) p.first_open_before = new Date(input.first_open_before).toISOString()
  if (input.starts_at) p.starts_at = new Date(input.starts_at).toISOString()
  if (input.ends_at) p.ends_at = new Date(input.ends_at).toISOString()
  if (input.percentile.trim()) p.percentile = Math.min(100, Math.max(0, Number(input.percentile)))
  return p
}

const opLabel = (op: SignalOp) => SIGNAL_OPS.find((o) => o.op === op)?.label ?? op
const day = (iso: string) => new Date(iso).toISOString().slice(0, 10)
const minute = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace("T", " ") + " UTC"

/**
 * A condition's predicate in plain language.
 *
 * Operators reason about "Android beta users", not about a JSON object. Showing the raw predicate
 * would make every condition look alike at a glance — the one thing a reusable-condition list must
 * avoid, since the point is recognising which one you are attaching.
 */
export function describePredicate(p: Predicate | null | undefined): string {
  if (!p) return "matches everyone"
  const parts: string[] = []
  if (p.platforms?.length) parts.push(`platform is ${p.platforms.join(" or ")}`)
  if (p.screens?.length) parts.push(`screen is ${p.screens.join(" or ")}`)
  if (p.min_app_version) parts.push(`app ≥ ${p.min_app_version}`)
  if (p.max_app_version) parts.push(`app ≤ ${p.max_app_version}`)
  if (p.min_build != null) parts.push(`build ≥ ${p.min_build}`)
  if (p.max_build != null) parts.push(`build ≤ ${p.max_build}`)
  if (p.min_os_version) parts.push(`OS ≥ ${p.min_os_version}`)
  if (p.max_os_version) parts.push(`OS ≤ ${p.max_os_version}`)
  if (p.countries?.length) parts.push(`country is ${p.countries.join(" or ")}`)
  if (p.languages?.length) parts.push(`language is ${p.languages.join(" or ")}`)
  for (const s of p.signals ?? []) {
    parts.push(`${s.key} ${opLabel(s.op)} ${Array.isArray(s.value) ? s.value.join(", ") : String(s.value)}`)
  }
  if (p.first_open_after) parts.push(`first opened after ${day(p.first_open_after)}`)
  if (p.first_open_before) parts.push(`first opened before ${day(p.first_open_before)}`)
  if (p.starts_at) parts.push(`from ${minute(p.starts_at)}`)
  if (p.ends_at) parts.push(`until ${minute(p.ends_at)}`)
  if (p.percentile != null) parts.push(`${p.percentile}% of devices`)
  // An empty predicate matches everyone — stated explicitly, because a blank cell would read as
  // "not configured yet" when it actually means "applies to every device".
  return parts.length ? parts.join(" and ") : "matches everyone"
}
