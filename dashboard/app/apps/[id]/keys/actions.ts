"use server"

import { requireUser } from "@/lib/require-user"
import { currentEnvironment } from "@/lib/current-environment"

// No revalidatePath (see __tests__/no-revalidate-path.test.ts): callers router.refresh().

/**
 * The environment's key. One per environment: a second is a rotation, not a sibling — keys
 * piling up was how a product ended up with fourteen of them and nobody sure which shipped.
 * Attestation is 'preferred': a request that carries a valid assertion is checked, a debug or
 * sideloaded build without one still works, so there is no separate "test" key to hand out.
 */
export async function createKey(appId: string) {
  const { supabase } = await requireUser()
  const environment = await currentEnvironment()
  const { data: active } = await supabase.from("app_key").select("id, expires_at")
    .eq("app_id", appId).eq("target_environment", environment).is("revoked_at", null).is("replaced_by", null)
  if (active?.length) return { error: `${environment} already has a key — rotate it instead.` }

  const { data: key, error: genError } = await supabase.rpc("generate_publishable_key", { p_env: "live" })
  if (genError || !key) return { error: "Could not generate a key." }
  const { error } = await supabase.from("app_key").insert({
    app_id: appId, key, environment: "live", target_environment: environment, attestation_policy: "preferred",
  })
  if (error) return { error: "Could not save the key." }
  return { ok: true as const, key: key as string }
}

/** Issues the replacement; the old key keeps working for `graceHours` so shipped builds don't break. */
export async function rotateKey(keyId: string, graceHours: number) {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc("rotate_app_key", { p_key: keyId, p_grace_hours: graceHours })
  if (error) return { error: error.message }
  return { ok: true as const, key: data as string }
}

export async function revokeKey(keyId: string, appId: string) {
  const { supabase } = await requireUser()
  const { error } = await supabase
    .from("app_key")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", keyId)
    .eq("app_id", appId) // belt and braces over the policy
  if (error) return { error: "Could not revoke the key." }
  return { ok: true }
}
