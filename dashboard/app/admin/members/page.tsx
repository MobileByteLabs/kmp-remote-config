export const runtime = "edge"

import { requireUser } from "@/lib/require-user"
import { loadAppList } from "@/lib/fleet"
import { Shell } from "@/components/Shell"
import { InviteMember } from "@/components/InviteMember"
import { MemberRoleSelect } from "@/components/MemberRoleSelect"
import { memberAccess, type Membership } from "@/lib/members"

/**
 * Members, from mockup 08.
 *
 * Membership is PER APP in this schema — `app_member(app_id, user_id, role)` — so "account
 * members" is a derived view: one row per person, with the apps they can reach. Presenting it
 * as a flat account roster would imply an account-wide role that does not exist, and an
 * operator would reasonably expect changing it to apply everywhere.
 */
export default async function MembersPage() {
  const { user, supabase } = await requireUser()
  const fleet = await loadAppList(supabase)

  const [{ data }, { data: profiles }, { data: invites }, { data: creators }] = await Promise.all([
    supabase.from("app_member").select("user_id, role, app_id"),
    // Readable only for people you share an app with — see the profile_select policy. This is
    // what lets a colleague render as an address instead of a truncated uuid.
    supabase.from("profile").select("user_id, email"),
    supabase
      .from("app_invitation")
      .select("id, email, role, app_id, expires_at")
      .is("accepted_at", null)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false }),
    supabase.from("app").select("id, display_name, owner_id"),
  ])
  const rows = (data ?? []) as Membership[]
  const emailOf = new Map<string, string>(
    ((profiles ?? []) as { user_id: string; email: string }[]).map((p) => [p.user_id, p.email]),
  )

  const byUser = memberAccess(rows, user.id, (creators ?? []) as { id: string; display_name: string; owner_id: string | null }[])

  return (
    <Shell userEmail={user.email ?? null} apps={fleet}>
      <div className="p-6">
        <h1 className="font-display text-2xl font-bold tracking-tight">Members</h1>
        <p className="mt-1 max-w-2xl text-sm text-secondary">
          Access is granted per app, not per account. Someone can be an owner of one app and have
          no access to another — which is why each person is listed with their role in every app.
          Owners change roles here; every app always keeps at least one owner, and only the person
          who created an app can change their own role in it.
        </p>

        <section className="mt-6 overflow-hidden rounded-lg border border-outline_variant bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-outline_variant bg-surface_variant/50 text-[11px] uppercase tracking-wide text-secondary">
              <tr>
                <th className="px-5 py-2.5 font-semibold">Person</th>
                <th className="px-5 py-2.5 font-semibold">Access — role in each app</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline_variant">
              {[...byUser.entries()].map(([userId, access]) => (
                <tr key={userId} data-testid="member-row">
                  <td className="px-5 py-3">
                    {/* Addresses come from `profile`, which the invite flow populates at
                        sign-in. `auth.users` is still not readable through RLS — exposing a
                        lookup of it would be an email-enumeration surface — so `profile` is
                        scoped to people you already share an app with. Anyone who has not
                        signed in since that table existed still shows by id. */}
                    {userId === user.id || emailOf.has(userId)
                      ? <span className="font-medium">{userId === user.id ? user.email : emailOf.get(userId)}</span>
                      : <span className="font-mono text-xs text-secondary">{userId.slice(0, 8)}…</span>}
                    {userId === user.id && (
                      <span className="ml-2 rounded bg-primary_container px-1.5 py-0.5 text-[10px] font-semibold text-on_primary_container">
                        you
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <ul className="space-y-1.5">
                      {access.map((a) => (
                        <li key={a.appId} className="flex items-center gap-3">
                          <span className="min-w-32 text-on_surface_variant">{a.appName}</span>
                          <MemberRoleSelect userId={userId} access={a} />
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <InviteMember
          apps={fleet.map((a) => ({ id: a.id, display_name: a.display_name }))}
          pending={(invites ?? []) as {
            id: string; email: string; role: string; app_id: string; expires_at: string
          }[]}
        />

        <div className="mt-6 flex gap-3 rounded-lg border border-outline_variant bg-surface p-4 text-sm text-on_surface_variant">
          <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden>info</span>
          <p>
            <strong className="font-semibold text-on_surface">Why admin lives down here.</strong>{" "}
            Members, the audit log, API access and billing are account-wide and some are
            irreversible. Keeping them in a separate bottom-left group means someone reaching for
            Parameters never lands on Billing by muscle memory.
          </p>
        </div>
      </div>
    </Shell>
  )
}
