"use server"

import { requireUser } from "@/lib/require-user"
import { parseEnvironment } from "@/lib/environment"

// No revalidatePath (see __tests__/no-revalidate-path.test.ts): the caller router.refresh()es.

/**
 * Replace `to`'s drafts with a copy of `from`'s (migration 034). Publishes nothing: what devices on
 * `to` receive changes only when someone publishes `to`.
 */
export async function promoteEnvironment(appId: string, from: string, to: string) {
  const { supabase } = await requireUser()
  const f = parseEnvironment(from), t = parseEnvironment(to)
  if (f !== from || t !== to || f === t) return { error: "Pick two different environments." }
  const { data, error } = await supabase.rpc("promote_environment", { p_app: appId, p_from: f, p_to: t })
  if (error) return { error: error.message }
  return { copied: data as { conditions: number; parameters: number; configs: number } }
}
