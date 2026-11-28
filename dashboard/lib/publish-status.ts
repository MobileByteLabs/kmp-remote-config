import type { SupabaseClient } from "@supabase/supabase-js"

export type StagedChange = {
  id: string
  /** What changed: a UI config or a typed parameter (both ride in a published version since 026). */
  subject: "config" | "parameter"
  template_id: string
  label: string
  kind: "new" | "modified" | "removed"
  before: unknown | null
  after: unknown | null
}

export type PublishStatus = {
  liveVersion: number | null
  staged: StagedChange[]
}

type Row = Record<string, unknown>

/**
 * The fields of a config a device actually receives. Including updated_at or version here would
 * mark every row changed forever, which trains an operator to ignore the pill. rollout_percentage
 * is compared like any other served field: omitting it let an operator move a
 * config from 10% to 100% with the dashboard reporting nothing staged.
 */
function servedConfig(r: Row) {
  return {
    template_id: r.template_id, payload: r.payload, display: r.display, priority: r.priority,
    rollout_percentage: r.rollout_percentage ?? 100,
    // Targeting, schedule and frequency: v1-configs filters on every one of these, so an edit to
    // any of them changes which devices see the config. Omitting them published v7 of
    // rconfig-sample (forced update scoped to ≤ 0.9.9) as "no device-visible change".
    platforms: r.platforms ?? [], screens: r.screens ?? [],
    min_app_version: r.min_app_version ?? null, max_app_version: r.max_app_version ?? null,
    starts_at: r.starts_at ?? null, ends_at: r.ends_at ?? null,
    is_dismissible: r.is_dismissible ?? null, max_impressions: r.max_impressions ?? null,
    cooldown_hours: r.cooldown_hours ?? null,
  }
}

/**
 * The fields of a parameter a device's resolution depends on. A condition's name and id, and the
 * parameter's description, are dashboard labels — renaming them changes nothing on a device, so
 * they must not stage a change.
 */
function servedParameter(p: Row) {
  const overrides = (Array.isArray(p.overrides) ? p.overrides : []) as Row[]
  return {
    type: p.type,
    default_value: p.default_value,
    // getAll(group) reads it, so a regroup is a device-visible change.
    group: p.group ?? null,
    overrides: overrides.map((o) => ({
      priority: o.priority,
      value: o.value,
      predicate: (o.condition as Row | undefined)?.predicate ?? null,
    })),
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Diff two config sets (draft rows or published snapshot rows — both carry the served fields). */
export function diffConfigs(before: Row[], after: Row[]): StagedChange[] {
  const was = new Map(before.map((r) => [String(r.id), r]))
  const out: StagedChange[] = []
  const seen = new Set<string>()
  for (const r of after) {
    const id = String(r.id)
    seen.add(id)
    const tpl = String(r.template_id ?? "")
    const prev = was.get(id)
    if (!prev) {
      out.push({ id, subject: "config", template_id: tpl, label: tpl, kind: "new", before: null, after: servedConfig(r) })
    } else if (!same(servedConfig(prev), servedConfig(r))) {
      out.push({ id, subject: "config", template_id: tpl, label: tpl, kind: "modified", before: servedConfig(prev), after: servedConfig(r) })
    }
  }
  // Present before, absent after: disabling or deleting a config is a change devices will see,
  // and it is the one most easily forgotten — there is no row left to carry an updated_at.
  for (const [id, r] of was) {
    if (seen.has(id)) continue
    const tpl = String(r.template_id ?? "")
    out.push({ id, subject: "config", template_id: tpl, label: tpl, kind: "removed", before: servedConfig(r), after: null })
  }
  return out
}

/** Diff two parameter snapshots (the shape `parameter_snapshot()` returns), keyed by parameter key. */
export function diffParameters(before: Row[], after: Row[]): StagedChange[] {
  const was = new Map(before.map((p) => [String(p.key), p]))
  const out: StagedChange[] = []
  const seen = new Set<string>()
  for (const p of after) {
    const key = String(p.key)
    seen.add(key)
    const prev = was.get(key)
    if (!prev) {
      out.push({ id: `param:${key}`, subject: "parameter", template_id: "parameter", label: key, kind: "new", before: null, after: servedParameter(p) })
    } else if (!same(servedParameter(prev), servedParameter(p))) {
      out.push({ id: `param:${key}`, subject: "parameter", template_id: "parameter", label: key, kind: "modified", before: servedParameter(prev), after: servedParameter(p) })
    }
  }
  for (const [key, p] of was) {
    if (seen.has(key)) continue
    out.push({ id: `param:${key}`, subject: "parameter", template_id: "parameter", label: key, kind: "removed", before: servedParameter(p), after: null })
  }
  return out
}

/**
 * Compare the current DRAFTS against the latest published snapshot.
 *
 * Diffed by CONTENT, not by `updated_at`: the operator needs to know what will actually change on
 * devices, not what was recently touched. Parameters are rendered by the database's own
 * `parameter_snapshot()` — the same function publish() stores — so the draft side and the
 * published side can never disagree about shape.
 */
export async function getPublishStatus(
  supabase: SupabaseClient,
  appId: string,
  environment: string = "prod",
): Promise<PublishStatus> {
  const [{ data: latest }, { data: drafts }, { data: draftParams }] = await Promise.all([
    supabase.from("config_version").select("version, content, parameters")
      .eq("app_id", appId).eq("environment", environment).order("version", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("config").select("id, template_id, payload, display, priority, is_enabled, rollout_percentage, platforms, screens, min_app_version, max_app_version, starts_at, ends_at, is_dismissible, max_impressions, cooldown_hours")
      .eq("app_id", appId).eq("environment", environment).eq("is_enabled", true).order("priority", { ascending: false }),
    supabase.rpc("parameter_snapshot", { p_app: appId, p_env: environment }),
  ])

  const staged = [
    ...diffConfigs((latest?.content ?? []) as Row[], (drafts ?? []) as Row[]),
    ...diffParameters((latest?.parameters ?? []) as Row[], (draftParams ?? []) as Row[]),
  ]
  return { liveVersion: latest?.version ?? null, staged }
}
