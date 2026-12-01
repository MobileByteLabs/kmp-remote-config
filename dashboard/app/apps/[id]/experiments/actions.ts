"use server"

import { requireUser } from "@/lib/require-user"
import { currentEnvironment } from "@/lib/current-environment"

// No revalidatePath (see __tests__/no-revalidate-path.test.ts): callers router.refresh().

export type NewExperiment = {
  name: string
  goal_event: string
  traffic_percent: number
  mode: "ab" | "bandit"
  condition_id: string | null
  parameter_key: string
  control_value: unknown
  treatment_value: unknown
  treatment_weight: number // basis points; control gets the rest
}

/** Creates a DRAFT experiment (control + one treatment) in the environment being edited. */
export async function createExperiment(appId: string, x: NewExperiment) {
  const { supabase } = await requireUser()
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(x.goal_event)) return { error: "The goal event must be snake_case, e.g. purchase_completed." }
  if (x.treatment_weight < 1 || x.treatment_weight > 9999) return { error: "Each variant needs some traffic." }
  const { data: exp, error } = await supabase.from("experiment").insert({
    app_id: appId, environment: await currentEnvironment(), name: x.name.trim(), goal_event: x.goal_event,
    traffic_percent: x.traffic_percent, mode: x.mode, condition_id: x.condition_id,
  }).select("id").single()
  if (error) return { error: error.message }
  const { error: vErr } = await supabase.from("experiment_variant").insert([
    { experiment_id: exp.id, name: "control", is_control: true, weight: 10000 - x.treatment_weight, values: { [x.parameter_key]: x.control_value } },
    { experiment_id: exp.id, name: "treatment", is_control: false, weight: x.treatment_weight, values: { [x.parameter_key]: x.treatment_value } },
  ])
  if (vErr) {
    await supabase.from("experiment").delete().eq("id", exp.id)
    return { error: vErr.message }
  }
  return { id: exp.id as string }
}

/** Start = validate + publish; the version that results carries the running experiment. */
export async function startExperiment(id: string) {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc("experiment_start", { p_experiment: id })
  return error ? { error: error.message } : { version: data as number }
}

export async function stopExperiment(id: string) {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc("experiment_stop", { p_experiment: id })
  return error ? { error: error.message } : { version: data as number }
}

export async function rolloutWinner(id: string, variantId: string) {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc("experiment_rollout_winner", { p_experiment: id, p_variant: variantId })
  return error ? { error: error.message } : { version: data as number }
}

export async function deleteDraftExperiment(id: string) {
  const { supabase } = await requireUser()
  const { error } = await supabase.from("experiment").delete().eq("id", id).eq("status", "draft")
  return error ? { error: error.message } : { ok: true }
}
