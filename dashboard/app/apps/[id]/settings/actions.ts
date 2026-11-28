"use server"

import { requireUser } from "@/lib/require-user"
import { validateSettings, type SettingsInput } from "@/lib/settings-validate"

// No revalidatePath (see __tests__/no-revalidate-path.test.ts): the form keeps the saved values as its own baseline.

/**
 * Writes the app's SDK settings through RLS (`app_settings_write`: owner/editor). A viewer's
 * update matches zero rows rather than erroring, so the row count is what proves it landed.
 */
export async function saveSettings(appId: string, environment: string, input: SettingsInput) {
  const errors = validateSettings(input)
  if (Object.keys(errors).length) return { error: Object.values(errors)[0]!, errors }
  const { supabase } = await requireUser()
  const { data, error } = await supabase
    .from("app_settings")
    .update({
      enabled: input.enabled,
      realtime_enabled: input.realtime_enabled,
      fetch_interval_seconds: input.fetch_interval_seconds,
      cache_ttl_seconds: input.cache_ttl_seconds,
      max_retries: input.max_retries,
      backoff_base_seconds: input.backoff_base_seconds,
      updated_at: new Date().toISOString(),
    })
    .eq("app_id", appId)
    .eq("environment", environment)
    .select("app_id")
  if (error) return { error: error.message }
  if (!data?.length) return { error: "You don't have permission to change this product's settings." }
  return { ok: true as const }
}
