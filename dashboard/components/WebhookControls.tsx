"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import {
  createWebhook, deleteWebhook, rotateWebhookSecret, sendTestWebhook, type WebhookEvent,
} from "@/app/apps/[id]/webhooks/actions"
import { WEBHOOK_KINDS, type WebhookKind } from "@/lib/webhook-kinds"

/** The secret, shown once. Leaving the panel is the only way to dismiss it. */
function SecretOnce({ secret, onDone }: { secret: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <div data-testid="webhook-secret" role="status" className="mt-3 rounded-lg border border-warning/40 bg-warning_container p-4 text-sm text-on_warning_container">
      <p className="font-semibold">Signing secret — copy it now. You will not see it again.</p>
      <div className="mt-2 flex items-center gap-2">
        <code className="flex-1 break-all rounded bg-surface px-2 py-1.5 font-mono text-xs text-on_surface">{secret}</code>
        <button type="button" onClick={async () => { await navigator.clipboard.writeText(secret); setCopied(true) }}
          className="rounded border border-outline px-2 py-1 text-xs font-medium">{copied ? "Copied" : "Copy"}</button>
      </div>
      <button type="button" onClick={onDone} className="mt-3 text-xs font-semibold underline">I have stored it</button>
    </div>
  )
}

export function NewWebhookForm({ appId }: { appId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<WebhookKind>("slack")
  const [url, setUrl] = useState("")
  const [token, setToken] = useState("")
  const [target, setTarget] = useState("")
  const [label, setLabel] = useState("")
  const [events, setEvents] = useState<WebhookEvent[]>(["publish", "rollback"])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const spec = WEBHOOK_KINDS.find((k) => k.kind === kind)!

  if (secret) return <SecretOnce secret={secret} onDone={() => { setSecret(null); setOpen(false) }} />
  if (!open) {
    return (
      <button data-testid="new-webhook" onClick={() => setOpen(true)}
        className="rounded bg-primary px-3 py-1.5 text-sm font-semibold text-on_primary hover:bg-primary/90">
        New webhook
      </button>
    )
  }
  const field = "mt-1 w-full rounded border border-outline_variant bg-surface px-3 py-2 font-mono text-sm"
  return (
    <form data-testid="webhook-form" className="mt-4 grid gap-4 rounded-lg border border-outline_variant bg-surface p-4"
      onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(null)
        const res = await createWebhook(appId, { kind, url, token, target, label, events })
        if ("error" in res && res.error) setErr(res.error)
        else {
          setUrl(""); setToken(""); setTarget(""); setLabel(""); router.refresh()
          if ("secret" in res && res.secret) setSecret(res.secret)
          else setOpen(false)
        }
        setBusy(false)
      }}>
      <fieldset>
        <legend className="text-sm font-medium">Destination</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {WEBHOOK_KINDS.map((k) => (
            <button type="button" key={k.kind} onClick={() => setKind(k.kind)} aria-pressed={kind === k.kind} data-testid={`kind-${k.kind}`}
              className={`rounded-full border px-3 py-1.5 text-sm ${kind === k.kind ? "border-primary bg-primary_container font-semibold text-on_primary_container" : "border-outline_variant text-on_surface_variant hover:bg-surface_variant"}`}>
              {k.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-secondary">{spec.help}</p>
      </fieldset>
      {spec.needs === "url" ? (
        <label className="text-sm">
          Webhook URL
          <input data-testid="webhook-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={spec.placeholder} className={field} />
        </label>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-sm">
            {"tokenLabel" in spec ? spec.tokenLabel : "Token"} <span className="text-secondary">(stored in Vault, never shown again)</span>
            <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} className={field} />
          </label>
          <label className="text-sm">
            {"targetLabel" in spec ? spec.targetLabel : "Target"}
            <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder={"targetPlaceholder" in spec ? spec.targetPlaceholder : ""} className={field} />
          </label>
        </div>
      )}
      <label className="text-sm">
        Name <span className="text-secondary">(optional)</span>
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="#releases" className={field} />
      </label>
      <fieldset className="text-sm">
        <legend>Events</legend>
        <div className="mt-1 flex gap-4">
          {(["publish", "rollback"] as WebhookEvent[]).map((ev) => (
            <label key={ev} className="flex items-center gap-1.5">
              <input type="checkbox" checked={events.includes(ev)}
                onChange={(e) => setEvents(e.target.checked ? [...events, ev] : events.filter((x) => x !== ev))} />
              {ev}
            </label>
          ))}
        </div>
      </fieldset>
      {err && <p role="alert" data-testid="webhook-error" className="text-sm text-error">{err}</p>}
      <div className="flex gap-2">
        <button disabled={busy} data-testid="save-webhook"
          className="rounded bg-primary px-4 py-2 text-sm font-semibold text-on_primary disabled:opacity-50">
          {busy ? "Creating…" : `Add ${spec.label}`}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-secondary hover:underline">Cancel</button>
      </div>
    </form>
  )
}

export function WebhookRowActions({ webhookId, kind = "generic" }: { webhookId: string; kind?: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const run = async (label: string, fn: () => Promise<{ error?: string } & Record<string, unknown>>) => {
    setBusy(label); setNote(null)
    const res = await fn()
    if (res.error) setNote(res.error)
    else router.refresh()
    setBusy(null)
    return res
  }

  if (secret) return <SecretOnce secret={secret} onDone={() => setSecret(null)} />
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
      <button data-testid="webhook-test" disabled={!!busy}
        onClick={async () => { const r = await run("test", () => sendTestWebhook(webhookId)); if (!r.error) setNote("Test queued — it is sent within a minute.") }}
        className="rounded border border-outline_variant px-2.5 py-1 font-medium hover:border-outline disabled:opacity-50">
        {busy === "test" ? "Queuing…" : "Send test"}
      </button>
      {kind === "generic" && (
        <button disabled={!!busy}
          onClick={async () => { const r = await run("rotate", () => rotateWebhookSecret(webhookId)); if (typeof r.secret === "string") setSecret(r.secret) }}
          className="rounded border border-outline_variant px-2.5 py-1 font-medium hover:border-outline disabled:opacity-50">
          Rotate secret
        </button>
      )}
      {confirmDelete ? (
        <span className="inline-flex items-center gap-2">
          <span className="text-on_error_container">Delete this webhook?</span>
          <button disabled={!!busy} onClick={() => run("delete", () => deleteWebhook(webhookId))} className="rounded bg-error px-2 py-1 text-white">Delete</button>
          <button onClick={() => setConfirmDelete(false)} className="text-secondary hover:underline">Cancel</button>
        </span>
      ) : (
        <button onClick={() => setConfirmDelete(true)} className="text-secondary hover:text-error hover:underline">Delete</button>
      )}
      {note && <span role="status" className="w-full text-right text-secondary">{note}</span>}
    </div>
  )
}
