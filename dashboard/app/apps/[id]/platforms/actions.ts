"use server"

import { requireUser } from "@/lib/require-user"
import { parseRegistration, type RegistrationInput } from "@/lib/registration"

// No revalidatePath (see __tests__/no-revalidate-path.test.ts): callers router.refresh().

/** Registers one platform, or all four for "kmp". A package another product holds is "not available". */
export async function registerPlatforms(appId: string, input: RegistrationInput) {
  const parsed = parseRegistration(input)
  if ("error" in parsed) return { error: parsed.error }
  const { platforms, bundleId, fingerprints, teamId, origins } = parsed.ok
  const { supabase } = await requireUser()
  const rows = platforms.map((platform) => ({
    app_id: appId, platform, bundle_id: bundleId,
    cert_fingerprints: platform === "android" ? fingerprints : [],
    team_id: platform === "ios" ? teamId : null,
    origins: platform === "web" ? origins : [],
  }))
  const { error } = await supabase.from("app_platform").insert(rows)
  if (error?.code === "23505") {
    return { error: `${bundleId} is not available — it is already registered${platforms.length > 1 ? " for one of these platforms" : ` for ${platforms[0]}`}, by this or another product. Ownership works like a Play package name.` }
  }
  if (error) return { error: error.message }
  return { ok: true as const }
}

export async function updatePlatform(id: string, input: { fingerprints: string; teamId: string; origins: string; bundleId: string; choice: RegistrationInput["choice"] }) {
  const parsed = parseRegistration(input)
  if ("error" in parsed) return { error: parsed.error }
  const { supabase } = await requireUser()
  const { fingerprints, teamId, origins } = parsed.ok
  const { data, error } = await supabase.from("app_platform")
    .update({ cert_fingerprints: fingerprints, team_id: teamId, origins }).eq("id", id).select("id")
  if (error) return { error: error.message }
  if (!data?.length) return { error: "You don't have permission to change this registration." }
  return { ok: true as const }
}

export async function removePlatform(id: string) {
  const { supabase } = await requireUser()
  const { error } = await supabase.from("app_platform").delete().eq("id", id)
  if (error) return { error: error.message }
  return { ok: true as const }
}
