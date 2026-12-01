"use client"

import { useRouter } from "next/navigation"
import { useState, useTransition } from "react"
import { setMemberRole } from "@/app/admin/members/actions"
import { ROLES, type Access } from "@/lib/members"

/** One person's role in one app: a select for owners, a badge (with the reason) for everyone else. */
export function MemberRoleSelect({ userId, access }: { userId: string; access: Access }) {
  const router = useRouter()
  const [role, setRole] = useState(access.role)
  const [error, setError] = useState<string | null>(null)
  const [busy, start] = useTransition()

  if (access.locked) {
    return (
      <span title={access.locked} className="rounded bg-surface_variant px-1.5 py-0.5 font-mono text-[10px] text-on_surface_variant">
        {access.role}
      </span>
    )
  }

  return (
    <span className="inline-flex items-center gap-2">
      <select
        aria-label={`Role in ${access.appName}`}
        data-testid="member-role"
        value={role}
        disabled={busy}
        onChange={(e) => {
          const next = e.target.value
          const before = role
          // Losing owner access is the one change a mis-click must not make silently.
          if (before === "owner" && next !== "owner" &&
              !window.confirm(`Remove owner access in ${access.appName}? They will no longer manage members or keys.`)) {
            e.target.value = before
            return
          }
          setRole(next)
          setError(null)
          start(async () => {
            const r = await setMemberRole({ appId: access.appId, userId, role: next })
            if (!r.ok) { setRole(before); setError(r.error); return }
            router.refresh()
          })
        }}
        className="rounded border border-outline_variant bg-surface px-2 py-1 text-xs disabled:opacity-60"
      >
        {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
      {error && <span role="alert" className="text-xs text-error">{error}</span>}
    </span>
  )
}
