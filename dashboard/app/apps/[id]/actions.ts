"use server"

import { currentEnvironment } from "@/lib/current-environment"
import { requireUser } from "@/lib/require-user"

/**
 * Publishing and rollback both go through the SQL routines rather than writing
 * `config_version` from here. The table has no write policy and an append-only trigger: the
 * routines are the only sanctioned way in, and they carry the membership check and the row
 * lock that stops two concurrent publishes colliding on a version number.
 */
export async function publishApp(appId: string, description?: string) {
  const { supabase } = await requireUser()
  // The note is optional; publish() stores an empty one as NULL.
  const { data, error } = await supabase.rpc("publish", { p_app: appId, p_description: description ?? null, p_env: await currentEnvironment() })
  if (error) return { error: error.message }
  return { version: data as number }
}

export async function rollbackApp(appId: string, version: number) {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc("rollback_to", { p_app: appId, p_version: version, p_env: await currentEnvironment() })
  if (error) return { error: error.message }
  return { version: data as number }
}
