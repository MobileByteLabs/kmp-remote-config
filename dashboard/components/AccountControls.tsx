"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { leaveProduct, updateDisplayName } from "@/app/account/actions"

export function DisplayNameForm({ initial }: { initial: string }) {
  const router = useRouter()
  const [name, setName] = useState(initial)
  const [msg, setMsg] = useState<string | null>(null)
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
      e.preventDefault()
      const r = await updateDisplayName(name)
      setMsg("error" in r ? r.error ?? "Could not save." : "Saved.")
      if (!("error" in r)) router.refresh()
    }}>
      <label className="text-sm">
        Display name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80}
          className="mt-1 block w-64 rounded-md border border-outline_variant bg-surface px-3 py-2 text-sm" />
      </label>
      <button disabled={name.trim() === initial.trim()} className="rounded-md bg-primary px-3.5 py-2 text-sm font-semibold text-on_primary disabled:opacity-50">Save</button>
      {msg && <span role="status" className="text-sm text-secondary">{msg}</span>}
    </form>
  )
}

export function LeaveButton({ appId, name }: { appId: string; name: string }) {
  const router = useRouter()
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!confirm) return <button onClick={() => setConfirm(true)} className="text-xs text-error hover:underline">Leave</button>
  return (
    <span className="text-xs">
      Lose access to {name}?{" "}
      <button className="font-semibold text-error" onClick={async () => {
        const r = await leaveProduct(appId)
        if ("error" in r) setError(r.error ?? "Could not leave.")
        else router.refresh()
      }}>Leave</button>{" "}
      <button className="text-secondary" onClick={() => setConfirm(false)}>Stay</button>
      {error && <span role="alert" className="ml-2 text-error">{error}</span>}
    </span>
  )
}
