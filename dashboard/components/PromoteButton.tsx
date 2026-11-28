"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { ENV_COOKIE } from "@/lib/environment"
import { promoteEnvironment } from "@/app/apps/[id]/environments/actions"

/** Promote `from` → `to`, then switch the dashboard to `to` so the operator lands on what to publish. */
export function PromoteButton({ appId, from, to }: { appId: string; from: string; to: string }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  if (!confirming) {
    return (
      <button data-testid={`promote-${from}-${to}`} onClick={() => setConfirming(true)}
        className="rounded bg-primary px-3 py-1.5 text-sm font-semibold text-on_primary hover:bg-primary/90">
        Promote {from} → {to}
      </button>
    )
  }
  return (
    <div className="space-y-2 text-sm">
      <p className="text-on_surface_variant">
        Replace every <strong>{to}</strong> draft with a copy of <strong>{from}</strong>&apos;s? Nothing is published —
        you review and publish {to} afterwards.
      </p>
      <div className="flex items-center gap-2">
        <button data-testid={`confirm-promote-${from}-${to}`} disabled={busy}
          onClick={async () => {
            setBusy(true)
            const res = await promoteEnvironment(appId, from, to)
            if ("error" in res && res.error) { setMsg(res.error); setBusy(false); return }
            document.cookie = `${ENV_COOKIE}=${to}; path=/; max-age=31536000; samesite=lax; secure`
            router.push(`/apps/${appId}/publish`)
            router.refresh()
          }}
          className="rounded bg-primary px-3 py-1.5 font-semibold text-on_primary disabled:opacity-50">
          {busy ? "Promoting…" : "Promote"}
        </button>
        <button onClick={() => setConfirming(false)} className="text-secondary hover:underline">Cancel</button>
      </div>
      {msg && <p role="alert" className="text-error">{msg}</p>}
    </div>
  )
}
