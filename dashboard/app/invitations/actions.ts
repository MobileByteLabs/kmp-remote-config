"use server"

import { requireUser } from "@/lib/require-user"

// No revalidatePath (see __tests__/no-revalidate-path.test.ts): callers router.refresh().

export async function respondToInvitation(id: string, accept: boolean) {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc("invitation_respond", { p_invitation: id, p_accept: accept })
  if (error) return { error: error.message }
  return { ok: true as const, appId: data as string }
}
