"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { registerPlatforms, removePlatform, updatePlatform } from "@/app/apps/[id]/platforms/actions"
import type { PlatformChoice } from "@/lib/registration"

const CHOICES: { value: PlatformChoice; label: string }[] = [
  { value: "kmp", label: "Kotlin Multiplatform — Android, iOS, desktop and web" },
  { value: "android", label: "Android" },
  { value: "ios", label: "iOS" },
  { value: "desktop", label: "Desktop (JVM)" },
  { value: "web", label: "Web" },
]

const input = "mt-1 block w-full rounded-md border border-outline_variant bg-surface px-3 py-2 text-sm"

export function AddPlatformForm({ appId, defaultBundle }: { appId: string; defaultBundle: string }) {
  const router = useRouter()
  const [choice, setChoice] = useState<PlatformChoice>("kmp")
  const [bundleId, setBundleId] = useState(defaultBundle)
  const [fingerprints, setFingerprints] = useState("")
  const [teamId, setTeamId] = useState("")
  const [origins, setOrigins] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const has = (p: string) => choice === "kmp" || choice === p

  return (
    <form
      data-testid="add-platform"
      className="grid gap-4 md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        const r = await registerPlatforms(appId, { choice, bundleId, fingerprints, teamId, origins })
        if ("error" in r) setError(r.error ?? "Could not register.")
        else { setFingerprints(""); setOrigins(""); setTeamId(""); router.refresh() }
        setBusy(false)
      }}
    >
      <label className="text-sm font-medium">
        Platform
        <select value={choice} onChange={(e) => setChoice(e.target.value as PlatformChoice)} className={input}>
          {CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </label>
      <label className="text-sm font-medium">
        Package name / bundle id
        <input value={bundleId} onChange={(e) => setBundleId(e.target.value)} placeholder="com.example.app" className={`${input} font-mono`} required />
      </label>
      {has("android") && (
        <label className="text-sm font-medium md:col-span-2">
          Android signing-certificate fingerprints <span className="font-normal text-secondary">(SHA-1 or SHA-256, one per line — debug, upload and Play app-signing)</span>
          <textarea value={fingerprints} onChange={(e) => setFingerprints(e.target.value)} rows={3}
            placeholder="5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25" className={`${input} font-mono text-xs`} />
          <span className="mt-1 block text-xs font-normal text-secondary">
            <code>./gradlew signingReport</code>, or Play Console → Test and release → App integrity. Required for Android: it is what ties a request to your build.
          </span>
        </label>
      )}
      {has("ios") && (
        <label className="text-sm font-medium">
          Apple team id <span className="font-normal text-secondary">(optional)</span>
          <input value={teamId} onChange={(e) => setTeamId(e.target.value)} placeholder="ABCDE12345" className={`${input} font-mono`} />
        </label>
      )}
      {has("web") && (
        <label className="text-sm font-medium">
          Allowed web origins <span className="font-normal text-secondary">(one per line; empty = any)</span>
          <textarea value={origins} onChange={(e) => setOrigins(e.target.value)} rows={2}
            placeholder="https://app.example.com" className={`${input} font-mono text-xs`} />
        </label>
      )}
      <div className="flex items-center gap-3 md:col-span-2">
        <button disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on_primary disabled:opacity-60">
          {busy ? "Registering…" : choice === "kmp" ? "Register all four" : "Register"}
        </button>
        {error && <p role="alert" data-testid="register-error" className="text-sm text-error">{error}</p>}
      </div>
    </form>
  )
}

export function FingerprintEditor({ id, platform, bundleId, value, teamId, origins }: {
  id: string; platform: "android" | "ios" | "desktop" | "web"; bundleId: string; value: string[]; teamId: string | null; origins: string[]
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [fp, setFp] = useState(value.join("\n"))
  const [team, setTeam] = useState(teamId ?? "")
  const [org, setOrg] = useState(origins.join("\n"))
  const [error, setError] = useState<string | null>(null)
  if (platform === "desktop") return null
  if (!open) return <button onClick={() => setOpen(true)} className="text-xs text-primary hover:underline">Edit</button>
  return (
    <div className="mt-2 space-y-2">
      {platform === "android" && <textarea value={fp} onChange={(e) => setFp(e.target.value)} rows={3} className={`${input} font-mono text-xs`} />}
      {platform === "ios" && <input value={team} onChange={(e) => setTeam(e.target.value)} placeholder="Team id" className={`${input} font-mono`} />}
      {platform === "web" && <textarea value={org} onChange={(e) => setOrg(e.target.value)} rows={2} className={`${input} font-mono text-xs`} />}
      <div className="flex gap-2">
        <button
          onClick={async () => {
            const r = await updatePlatform(id, { choice: platform, bundleId, fingerprints: fp, teamId: team, origins: org })
            if ("error" in r) setError(r.error ?? "Could not save.")
            else { setOpen(false); router.refresh() }
          }}
          className="rounded bg-primary px-3 py-1 text-xs font-semibold text-on_primary"
        >Save</button>
        <button onClick={() => setOpen(false)} className="text-xs text-secondary">Cancel</button>
      </div>
      {error && <p role="alert" className="text-xs text-error">{error}</p>}
    </div>
  )
}

export function RemovePlatformButton({ id }: { id: string }) {
  const router = useRouter()
  const [confirm, setConfirm] = useState(false)
  if (!confirm) return <button onClick={() => setConfirm(true)} className="text-xs text-error hover:underline">Remove</button>
  return (
    <span className="text-xs">
      Builds with this id stop getting config.{" "}
      <button onClick={async () => { await removePlatform(id); router.refresh() }} className="font-semibold text-error">Remove</button>{" "}
      <button onClick={() => setConfirm(false)} className="text-secondary">Keep</button>
    </span>
  )
}
