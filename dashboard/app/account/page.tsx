export const runtime = "edge"

import Link from "next/link"
import { requireUser } from "@/lib/require-user"
import { loadAppList } from "@/lib/fleet"
import { Shell } from "@/components/Shell"
import { DisplayNameForm, LeaveButton } from "@/components/AccountControls"

/** Your profile, the products you belong to, invitations, tokens and sign-out — everything about YOU. */
export default async function AccountPage() {
  const { user, supabase } = await requireUser()
  const [apps, { data: memberships }, { data: owned }, { data: invites }, { count: tokens }] = await Promise.all([
    loadAppList(supabase),
    supabase.from("app_member").select("app_id, role").eq("user_id", user.id),
    supabase.from("app").select("id").eq("owner_id", user.id),
    supabase.rpc("my_invitations"),
    supabase.from("access_token").select("id", { count: "exact", head: true }).is("revoked_at", null),
  ])
  const meta = (user.user_metadata ?? {}) as { full_name?: string; name?: string; avatar_url?: string; picture?: string }
  const name = meta.full_name ?? meta.name ?? ""
  const avatar = meta.avatar_url ?? meta.picture
  const created = new Set((owned ?? []).map((a) => a.id))
  const roleOf = new Map((memberships ?? []).map((m) => [m.app_id, m.role]))
  const provider = (user.app_metadata?.provider as string | undefined) ?? "email"

  return (
    <Shell userEmail={user.email ?? null} apps={apps}>
      <div className="mx-auto max-w-3xl space-y-6 p-6">
        <h1 className="font-display text-2xl font-bold tracking-tight">Account</h1>

        <section className="flex flex-wrap items-center gap-5 rounded-lg border border-outline_variant bg-surface p-5" data-testid="profile">
          {avatar
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={avatar} alt="" className="h-16 w-16 rounded-full" referrerPolicy="no-referrer" />
            : <span className="flex h-16 w-16 items-center justify-center rounded-full bg-secondary_container text-2xl font-semibold text-on_secondary_container">{(user.email ?? "?").slice(0, 1).toUpperCase()}</span>}
          <div className="min-w-0 flex-1">
            <p className="text-lg font-semibold">{name || user.email}</p>
            <p className="text-sm text-secondary">{user.email} · signed in with {provider === "google" ? "Google" : provider}</p>
            <p className="text-xs text-secondary">Member since {new Date(user.created_at).toLocaleDateString()}</p>
          </div>
          <div className="w-full"><DisplayNameForm initial={name} /></div>
        </section>

        <section className="rounded-lg border border-outline_variant bg-surface">
          <header className="flex items-center justify-between border-b border-outline_variant px-5 py-3">
            <h2 className="font-headline text-sm font-semibold">Your products ({apps.length})</h2>
            <Link href="/onboarding" className="text-sm text-primary hover:underline">New product</Link>
          </header>
          <ul className="divide-y divide-outline_variant">
            {apps.length === 0 && <li className="px-5 py-4 text-sm text-secondary">None yet.</li>}
            {apps.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-5 py-3">
                <Link href={`/apps/${a.id}`} className="flex-1 font-medium text-primary hover:underline">{a.display_name}</Link>
                <span className="rounded bg-surface_variant px-2 py-0.5 font-mono text-[11px]">{created.has(a.id) ? "creator" : roleOf.get(a.id) ?? "member"}</span>
                {!created.has(a.id) && <LeaveButton appId={a.id} name={a.display_name} />}
              </li>
            ))}
          </ul>
        </section>

        <section className="grid gap-4 sm:grid-cols-2">
          <Link href="/invitations" className="rounded-lg border border-outline_variant bg-surface p-5 hover:border-primary">
            <p className="text-sm font-semibold">Invitations</p>
            <p className="mt-1 text-sm text-secondary">{(invites ?? []).length ? `${(invites ?? []).length} waiting for you` : "None open"}</p>
          </Link>
          <Link href="/account/tokens" className="rounded-lg border border-outline_variant bg-surface p-5 hover:border-primary">
            <p className="text-sm font-semibold">Access tokens</p>
            <p className="mt-1 text-sm text-secondary">{tokens ?? 0} active — for the CLI, MCP and the admin API</p>
          </Link>
        </section>

        <section className="rounded-lg border border-outline_variant bg-surface p-5">
          <h2 className="font-headline text-sm font-semibold">Sessions</h2>
          <div className="mt-3 flex flex-wrap gap-3">
            <a href="/auth/logout" className="rounded-md border border-outline_variant px-3.5 py-2 text-sm font-medium hover:bg-surface_variant">Sign out</a>
            <a href="/auth/logout?scope=global" className="rounded-md border border-outline_variant px-3.5 py-2 text-sm font-medium hover:bg-surface_variant">Sign out on every device</a>
          </div>
        </section>

        <section className="rounded-lg border border-error/30 bg-surface p-5">
          <h2 className="font-headline text-sm font-semibold text-error">Delete account</h2>
          <p className="mt-1 text-sm text-secondary">
            Delete or hand over the products you created first (their publishable keys stop working when they are deleted),
            then email <a className="text-primary hover:underline" href={`mailto:support@mobilebytesensei.com?subject=Delete%20my%20rconfig%20account&body=Account:%20${encodeURIComponent(user.email ?? "")}`}>support@mobilebytesensei.com</a> from {user.email} and we erase the account within 30 days.
          </p>
        </section>
      </div>
    </Shell>
  )
}
