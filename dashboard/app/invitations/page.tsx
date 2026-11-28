export const runtime = "edge"

import Link from "next/link"
import { requireUser } from "@/lib/require-user"
import { loadAppList } from "@/lib/fleet"
import { Shell } from "@/components/Shell"
import { InvitationCard, type MyInvitation } from "@/components/InvitationCard"

/** Products someone invited you to. Accepting adds you with the invited role; declining tells the owner. */
export default async function InvitationsPage() {
  const { user, supabase } = await requireUser()
  const [{ data }, apps] = await Promise.all([supabase.rpc("my_invitations"), loadAppList(supabase)])
  const invitations = (data ?? []) as MyInvitation[]
  return (
    <Shell userEmail={user.email ?? null} apps={apps}>
      <div className="mx-auto max-w-3xl space-y-5 p-6">
        <header>
          <h1 className="font-display text-2xl font-bold tracking-tight">Invitations</h1>
          <p className="mt-1 text-sm text-secondary">Sent to {user.email}. Accept to start managing the product.</p>
        </header>
        {invitations.length === 0 ? (
          <div className="rounded-lg border border-dashed border-outline_variant p-8 text-center text-sm text-secondary" data-testid="no-invitations">
            No open invitations.{" "}
            <Link href="/dashboard" className="text-primary hover:underline">Go to the dashboard</Link>
          </div>
        ) : (
          <ul className="space-y-3">{invitations.map((i) => <InvitationCard key={i.id} inv={i} />)}</ul>
        )}
      </div>
    </Shell>
  )
}
