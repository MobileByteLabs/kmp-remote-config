"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { createKey, revokeKey, rotateKey } from "@/app/apps/[id]/keys/actions"
import { GRACE_OPTIONS } from "@/lib/key-display"

export function CreateKeyButton({ appId, environment }: { appId: string; environment: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div>
      <button
        data-testid="create-key"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setError(null)
          const res = await createKey(appId)
          if ("error" in res) setError(res.error ?? "Could not create the key.")
          else router.refresh()
          setBusy(false)
        }}
        className="rounded-md bg-primary px-3.5 py-2 text-sm font-semibold text-on_primary disabled:opacity-60"
      >
        {busy ? "Creating…" : `Create ${environment} key`}
      </button>
      {error && <p role="alert" className="mt-1 text-xs text-error">{error}</p>}
    </div>
  )
}

export function CopyKey({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(value)
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}
      className="inline-flex items-center gap-1 rounded border border-outline_variant px-2 py-1 text-xs text-on_surface_variant hover:bg-surface_variant"
    >
      <span className="material-symbols-outlined text-[16px]" aria-hidden>content_copy</span>
      {copied ? "Copied" : "Copy"}
    </button>
  )
}

/**
 * Rotate: the replacement is issued now and the current key keeps serving for the chosen grace
 * period, so builds already in users' hands keep working while the new key ships.
 */
export function RotateKeyButton({ keyId }: { keyId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [grace, setGrace] = useState<number>(168)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) {
    return (
      <button data-testid="rotate-key" onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-md border border-outline_variant px-3 py-1.5 text-sm font-medium hover:bg-surface_variant">
        <span className="material-symbols-outlined text-[18px]" aria-hidden>autorenew</span>
        Rotate
      </button>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-outline_variant bg-surface_variant/50 p-2 text-sm">
      <label className="flex items-center gap-2">
        Old key stops
        <select value={grace} onChange={(e) => setGrace(Number(e.target.value))}
          className="rounded border border-outline_variant bg-surface px-2 py-1">
          {GRACE_OPTIONS.map((g) => <option key={g.hours} value={g.hours}>{g.label.toLowerCase()}</option>)}
        </select>
      </label>
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setError(null)
          const res = await rotateKey(keyId, grace)
          if ("error" in res) setError(res.error ?? "Could not rotate the key.")
          else { setOpen(false); router.refresh() }
          setBusy(false)
        }}
        className="rounded-md bg-primary px-3 py-1.5 font-semibold text-on_primary disabled:opacity-60"
      >
        {busy ? "Rotating…" : "Rotate key"}
      </button>
      <button onClick={() => setOpen(false)} className="px-2 text-secondary hover:underline">Cancel</button>
      {error && <p role="alert" className="w-full text-xs text-error">{error}</p>}
    </div>
  )
}

export function RevokeKeyButton({ keyId, appId, label = "Revoke now" }: { keyId: string; appId: string; label?: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)

  if (!confirming) {
    return (
      <button onClick={() => setConfirming(true)} className="text-xs text-error hover:underline">
        {label}
      </button>
    )
  }
  return (
    <span className="whitespace-nowrap text-xs">
      {/* Revocation is immediate and takes effect on the next SDK fetch, so it gets a
          confirm step rather than a bare button next to a key that is serving traffic. */}
      <span className="mr-2 text-on_surface_variant">Devices using it stop getting config. Revoke?</span>
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          await revokeKey(keyId, appId)
          router.refresh()
          setBusy(false)
        }}
        className="font-medium text-error hover:underline disabled:opacity-60"
      >
        {busy ? "…" : "Yes"}
      </button>
      <button onClick={() => setConfirming(false)} className="ml-2 text-secondary hover:underline">No</button>
    </span>
  )
}
