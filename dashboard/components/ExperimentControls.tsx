"use client"

import { useState } from "react"
import type { Recipe } from "@/lib/library"
import { useRouter } from "next/navigation"
import {
  createExperiment, deleteDraftExperiment, rolloutWinner, startExperiment, stopExperiment,
} from "@/app/apps/[id]/experiments/actions"

type Param = { key: string; type: string; default_value: unknown }
type Cond = { id: string; name: string }

const parse = (raw: string, type: string): unknown => {
  if (type === "boolean") return raw === "true"
  if (type === "number") return Number(raw)
  if (type === "json") return JSON.parse(raw)
  return raw
}
const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v))

export function NewExperimentForm({ appId, params, conditions, recipe }: {
  appId: string; params: Param[]; conditions: Cond[]
  /** From the library: opens the form prefilled with the recipe's arms and goal. */
  recipe?: Recipe
}) {
  const router = useRouter()
  const recipeParam = recipe && params.find((x) => x.key === recipe.parameter)
  const [open, setOpen] = useState(!!recipe)
  const [name, setName] = useState(recipe?.title ?? "")
  const [goal, setGoal] = useState(recipe?.goal ?? "")
  const [key, setKey] = useState(recipeParam?.key ?? params[0]?.key ?? "")
  const p = params.find((x) => x.key === key)
  const [control, setControl] = useState(recipe?.control ?? "")
  const [treatment, setTreatment] = useState(recipe?.treatment ?? "")
  const [split, setSplit] = useState(50)
  const [traffic, setTraffic] = useState(100)
  const [mode, setMode] = useState<"ab" | "bandit">("ab")
  const [cond, setCond] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  if (recipe && !recipeParam) {
    return (
      <p className="max-w-xs rounded-md border border-warning/30 bg-warning_container p-3 text-sm text-on_warning_container" data-testid="recipe-needs-param">
        This recipe tests the parameter <code className="font-mono">{recipe.parameter}</code>. Create it under Parameters
        (default <code className="font-mono">{recipe.control}</code>) and publish, then come back.
      </p>
    )
  }

  if (!open) {
    return (
      <button data-testid="new-experiment" onClick={() => { setOpen(true); setControl(p ? show(p.default_value) : "") }}
        disabled={params.length === 0}
        className="rounded bg-primary px-3 py-1.5 text-sm font-semibold text-on_primary hover:bg-primary/90 disabled:opacity-50">
        New experiment
      </button>
    )
  }
  const field = "w-full rounded border border-outline bg-surface px-2 py-1.5 text-sm"
  return (
    <form data-testid="experiment-form" className="grid gap-3 rounded-lg border border-outline_variant bg-surface p-5 text-sm md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(null)
        let control_value: unknown, treatment_value: unknown
        try { control_value = parse(control, p!.type); treatment_value = parse(treatment, p!.type) }
        catch { setErr(`Values must be valid ${p!.type}.`); setBusy(false); return }
        const res = await createExperiment(appId, {
          name, goal_event: goal, traffic_percent: traffic, mode, condition_id: cond || null,
          parameter_key: key, control_value, treatment_value, treatment_weight: split * 100,
        })
        setBusy(false)
        if ("error" in res && res.error) { setErr(res.error); return }
        router.push(`/apps/${appId}/experiments/${(res as { id: string }).id}`)
      }}>
      <label className="grid gap-1">Name<input data-testid="exp-name" required className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="Checkout button copy" /></label>
      <label className="grid gap-1">Goal event<input data-testid="exp-goal" required className={field} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="purchase_completed" /></label>
      <label className="grid gap-1">Parameter
        <select data-testid="exp-param" className={field} value={key} onChange={(e) => { setKey(e.target.value); const q = params.find((x) => x.key === e.target.value); setControl(q ? show(q.default_value) : "") }}>
          {params.map((x) => <option key={x.key} value={x.key}>{x.key} ({x.type})</option>)}
        </select>
      </label>
      <label className="grid gap-1">Audience
        <select data-testid="exp-condition" className={field} value={cond} onChange={(e) => setCond(e.target.value)}>
          <option value="">Everyone</option>
          {conditions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label className="grid gap-1">Control value<input data-testid="exp-control" className={field} value={control} onChange={(e) => setControl(e.target.value)} /></label>
      <label className="grid gap-1">Treatment value<input data-testid="exp-treatment" required className={field} value={treatment} onChange={(e) => setTreatment(e.target.value)} /></label>
      <label className="grid gap-1">Treatment share: {split}%<input type="range" min={1} max={99} value={split} onChange={(e) => setSplit(Number(e.target.value))} /></label>
      <label className="grid gap-1">Traffic in experiment: {traffic}%<input type="range" min={1} max={100} value={traffic} onChange={(e) => setTraffic(Number(e.target.value))} /></label>
      <label className="grid gap-1 md:col-span-2">Mode
        <select className={field} value={mode} onChange={(e) => setMode(e.target.value as "ab" | "bandit")}>
          <option value="ab">A/B — fixed split until you decide</option>
          <option value="bandit">Bandit — shift traffic to the better variant hourly (min 5% each)</option>
        </select>
      </label>
      {err && <p role="alert" className="text-error md:col-span-2">{err}</p>}
      <div className="flex gap-2 md:col-span-2">
        <button data-testid="exp-create" disabled={busy} className="rounded bg-primary px-3 py-1.5 font-semibold text-on_primary disabled:opacity-50">{busy ? "Creating…" : "Create draft"}</button>
        <button type="button" onClick={() => setOpen(false)} className="text-secondary hover:underline">Cancel</button>
      </div>
    </form>
  )
}

/** Start / Stop / Roll out / Delete — each confirms, and each start/stop/roll-out publishes a version. */
export function ExperimentActions({ appId, id, status, variants }: {
  appId: string; id: string; status: string; variants: { variant_id: string; name: string }[]
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const run = async (label: string, fn: () => Promise<{ error?: string; version?: number } | { ok: boolean }>) => {
    if (!confirm(label)) return
    setBusy(true); setMsg(null)
    const r = await fn() as { error?: string; version?: number }
    setBusy(false)
    if (r.error) { setMsg(r.error); return }
    setMsg(r.version ? `Published v${r.version}.` : null)
    router.refresh()
  }
  const btn = "rounded px-3 py-1.5 text-sm font-semibold disabled:opacity-50"
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "draft" && <>
        <button data-testid="exp-start" disabled={busy} className={`${btn} bg-primary text-on_primary`}
          onClick={() => run("Start this experiment? This publishes a new version.", () => startExperiment(id))}>Start</button>
        <button disabled={busy} className={`${btn} border border-outline`}
          onClick={() => run("Delete this draft?", async () => { const r = await deleteDraftExperiment(id); if (!("error" in r)) router.push(`/apps/${appId}/experiments`); return r })}>Delete draft</button>
      </>}
      {status === "running" && (
        <button data-testid="exp-stop" disabled={busy} className={`${btn} border border-outline`}
          onClick={() => run("Stop? Everyone goes back to the normal values. This publishes a new version.", () => stopExperiment(id))}>Stop</button>
      )}
      {(status === "running" || status === "stopped") && variants.map((v) => (
        <button key={v.variant_id} data-testid={`exp-rollout-${v.name}`} disabled={busy} className={`${btn} bg-tertiary_container text-on_tertiary_container`}
          onClick={() => run(`Roll out "${v.name}" to everyone in this experiment's audience? This publishes a new version.`, () => rolloutWinner(id, v.variant_id))}>
          Roll out {v.name}
        </button>
      ))}
      {msg && <span role="status" className="text-sm text-secondary">{msg}</span>}
    </div>
  )
}
