"use server"

import { currentEnvironment } from "@/lib/current-environment"
import { requireUser } from "@/lib/require-user"
import { toPredicate, type ConditionInput } from "@/lib/predicate"

export type { ConditionInput }

export async function createCondition(appId: string, input: ConditionInput) {
  const { supabase } = await requireUser()
  if (!input.name.trim()) return { error: "A condition needs a name — it is how you will recognise it when attaching it." }

  const { error } = await supabase.from("condition").insert({
    app_id: appId,
    environment: await currentEnvironment(),
    name: input.name.trim(),
    predicate: toPredicate(input),
    priority: input.priority,
  })
  if (error) {
    if (error.code === "23505") return { error: `A condition called "${input.name.trim()}" already exists.` }
    return { error: error.message }
  }
  return { ok: true }
}

export async function updateCondition(appId: string, conditionId: string, input: ConditionInput) {
  const { supabase } = await requireUser()
  const { error } = await supabase.from("condition")
    .update({
      name: input.name.trim(),
      predicate: toPredicate(input),
      priority: input.priority,
      updated_at: new Date().toISOString(),
    })
    .eq("id", conditionId)
  if (error) {
    if (error.code === "23505") return { error: `A condition called "${input.name.trim()}" already exists.` }
    return { error: error.message }
  }
  return { ok: true }
}

/**
 * Deleting a condition CASCADES to every override that references it, which is why the UI
 * shows the usage count and asks for confirmation naming it. The cascade is correct — an
 * override whose condition is gone can never match — but it is not obvious, and an operator
 * deleting "iOS users" should know it is removing values from four parameters.
 */
export async function deleteCondition(appId: string, conditionId: string) {
  const { supabase } = await requireUser()
  const { error } = await supabase.from("condition").delete().eq("id", conditionId)
  if (error) return { error: error.message }
  return { ok: true }
}
