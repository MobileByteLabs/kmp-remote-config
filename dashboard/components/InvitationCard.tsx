"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { respondToInvitation } from "@/app/invitations/actions"

export type MyInvitation = { id: string; app_id: string; app_name: string; role: string; invited_by: string; expires_at: string }

const ROLE: Record<string, string> = { owner: "owner — full control, can invite", editor: "editor — author and publish", viewer: "viewer — read only" }

export function InvitationCard({ inv }: { inv: MyInvitation }) {
  const router = useRouter()
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const answer = async (accept: boolean) => {
    setBusy(accept ? "accept" : "decline")
    setError(null)
    const r = await respondToInvitation(inv.id, accept)
    if ("error" in r) { setError(r.error ?? "Could not answer the invitation."); setBusy(null); return }
    if (accept) router.push(`/apps/${r.appId}`)
    else router.refresh()
  }
  return (
    <li className="flex flex-wrap items-center gap-4 rounded-lg border border-outline_variant bg-surface p-4" data-testid="invitation">
      <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary_container font-bold text-on_primary_container">
        {inv.app_name.slice(0, 1).toUpperCase()}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{inv.app_name}</p>
        <p className="text-sm text-secondary">
          {inv.invited_by} invited you as {ROLE[inv.role] ?? inv.role} · expires {new Date(inv.expires_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })}
        </p>
        {error && <p role="alert" className="mt-1 text-sm text-error">{error}</p>}
      </div>
      <div className="flex gap-2">
        <button disabled={!!busy} onClick={() => answer(false)}
          className="rounded-md border border-outline_variant px-3.5 py-2 text-sm font-medium hover:bg-surface_variant disabled:opacity-50">
          {busy === "decline" ? "Declining…" : "Decline"}
        </button>
        <button disabled={!!busy} onClick={() => answer(true)} data-testid="accept-invitation"
          className="rounded-md bg-primary px-3.5 py-2 text-sm font-semibold text-on_primary disabled:opacity-50">
          {busy === "accept" ? "Accepting…" : "Accept"}
        </button>
      </div>
    </li>
  )
}
