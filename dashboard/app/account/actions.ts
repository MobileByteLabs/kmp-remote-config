"use server"

import { requireUser } from "@/lib/require-user"

// No revalidatePath (see __tests__/no-revalidate-path.test.ts): callers router.refresh().

export async function leaveProduct(appId: string) {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc("leave_app", { p_app: appId })
  if (error) return { error: error.message }
  return { ok: true as const }
}

export async function updateDisplayName(name: string) {
  const { supabase } = await requireUser()
  const trimmed = name.trim().slice(0, 80)
  const { error } = await supabase.auth.updateUser({ data: { full_name: trimmed } })
  if (error) return { error: error.message }
  return { ok: true as const }
}
