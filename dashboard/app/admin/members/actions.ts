"use server"

import { requireUser } from "@/lib/require-user"
import { normalizeInviteEmail } from "@/lib/invite-email"

export type InviteResult =
  | { ok: true; email: string; invited: number; skipped: number; emailed: boolean }
  | { ok: false; error: string }

/**
 * Invite someone to an app by email.
 *
 * There is no invite LINK and no token in a URL. Sign-in here is Google OAuth, which already
 * proves control of the address, so a mailed token would be a second and weaker credential —
 * forwardable, loggable by a mail scanner, replayable — establishing something the identity
 * provider has established already. The invitation sits in the database until someone signs in
 * with that address, and `/auth/callback` claims it.
 *
 * The practical consequence, which the UI states rather than hides: nothing is emailed. The
 * inviter tells the person to sign in. Adding delivery later changes nothing about the grant.
 */
/**
 * Invites one address to one or more products (one invitation row each), then emails them once
 * through v1-invite-email. A product where they already have a pending invitation is skipped and
 * named, not treated as a failure of the whole invite.
 */
export async function inviteMember(input: {
  appIds: string[]
  email: string
  role: string
}): Promise<InviteResult> {
  const { user, supabase } = await requireUser()

  const parsed = normalizeInviteEmail(input.email)
  if (!parsed.ok) return parsed
  const email = parsed.email
  const appIds = [...new Set(input.appIds)].filter(Boolean)
  if (appIds.length === 0) return { ok: false, error: "Choose at least one app." }
  if (!["owner", "editor", "viewer"].includes(input.role)) return { ok: false, error: "Pick a role." }
  if (email === user.email?.toLowerCase()) {
    return { ok: false, error: "That is your own address — you already have access." }
  }

  const ids: string[] = []
  const skipped: string[] = []
  for (const appId of appIds) {
    const { data, error } = await supabase
      .from("app_invitation")
      .insert({ app_id: appId, email, role: input.role, invited_by: user.id })
      .select("id")
      .single()
    if (error?.code === "23505") { skipped.push(appId); continue }
    if (error?.code === "42501") return { ok: false, error: "Only an owner of each chosen app can invite people to it." }
    if (error) return { ok: false, error: error.message }
    ids.push(data.id)
  }

  // The invitation is saved either way; the email is a courtesy on top of it.
  let emailed = false
  if (ids.length) {
    const { data } = await supabase.functions.invoke("v1-invite-email", { body: { invitation_ids: ids } })
    emailed = (data as { sent?: number } | null)?.sent ? true : false
  }
  return { ok: true, email, invited: ids.length, skipped: skipped.length, emailed }
}

export async function revokeInvitation(id: string): Promise<{ ok: boolean; error?: string }> {
  const { supabase } = await requireUser()

  // An UPDATE rather than a DELETE: the row is the record that an invitation was extended and
  // withdrawn. Deleting it would make a re-invite look like the first one, and leave nothing
  // behind if someone later asks who had been offered access.
  const { error } = await supabase
    .from("app_invitation")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .is("accepted_at", null)

  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

/**
 * An owner changes someone's role in one app. RLS lets only owners update app_member; the 044 trigger
 * keeps an owner on every product and the creator's role in the creator's hands — its message is
 * shown as-is.
 */
export async function setMemberRole(input: {
  appId: string
  userId: string
  role: string
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { supabase } = await requireUser()
  if (!["owner", "editor", "viewer"].includes(input.role)) return { ok: false, error: "Pick a role." }

  const { data, error } = await supabase
    .from("app_member")
    .update({ role: input.role })
    .eq("app_id", input.appId)
    .eq("user_id", input.userId)
    .select("role")
  if (error) return { ok: false, error: error.message }
  // RLS hides rows a non-owner may not change, so the update matches nothing rather than failing.
  if (!data?.length) return { ok: false, error: "Only an owner of this app can change roles." }
  return { ok: true }
}
