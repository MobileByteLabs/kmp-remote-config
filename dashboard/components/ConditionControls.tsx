"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { createCondition, deleteCondition } from "@/app/apps/[id]/conditions/actions"
import { emptyConditionInput, SIGNAL_OPS, type ConditionInput, type SignalOp } from "@/lib/predicate"

const PLATFORMS = ["android", "ios", "web", "desktop", "wasm"]

const INPUT = "mt-1 w-full rounded border px-3 py-2 text-sm"
const HINT = "mt-1 block text-xs text-secondary"

export function NewConditionForm({ appId }: { appId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [form, setForm] = useState<ConditionInput>(emptyConditionInput)
  const set = (patch: Partial<ConditionInput>) => setForm({ ...form, ...patch })

  if (!open) {
    return (
      <button data-testid="new-condition" onClick={() => setOpen(true)}
        className="rounded bg-primary px-3 py-1.5 text-sm font-semibold text-on_primary hover:bg-primary/90">
        New condition
      </button>
    )
  }

  return (
    <form
      data-testid="condition-form"
      className="mt-4 grid gap-3 rounded border p-4 md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true); setErr(null)
        const res = await createCondition(appId, form)
        if ("error" in res && res.error) setErr(res.error)
        else { setOpen(false); router.refresh() }
        setBusy(false)
      }}
    >
      <label className="text-sm md:col-span-2">
        Name
        <input data-testid="condition-name" value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="Android beta users"
          className="mt-1 w-full rounded border px-3 py-2 text-sm" />
        <span className="mt-1 block text-xs text-secondary">
          How you will recognise it when attaching it to a parameter.
        </span>
      </label>

      <fieldset className="text-sm">
        <legend>Platforms</legend>
        <div className="mt-1 flex flex-wrap gap-3">
          <label className="flex items-center gap-1.5 font-medium">
            <input type="checkbox" checked={PLATFORMS.every((p) => form.platforms.includes(p))}
              onChange={(e) => setForm({ ...form, platforms: e.target.checked ? [...PLATFORMS] : [] })} />
            KMP (all)
          </label>
          {PLATFORMS.map((p) => (
            <label key={p} className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.platforms.includes(p)}
                onChange={(e) => setForm({
                  ...form,
                  platforms: e.target.checked
                    ? [...form.platforms, p]
                    : form.platforms.filter((x) => x !== p),
                })} />
              {p}
            </label>
          ))}
        </div>
        <span className="mt-1 block text-xs text-secondary">None selected means every platform.</span>
      </fieldset>

      <label className="text-sm">
        Priority
        <input type="number" value={form.priority}
          onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
          className="mt-1 w-full rounded border px-3 py-2 text-sm" />
        <span className="mt-1 block text-xs text-secondary">
          Default order when attaching. Each parameter keeps its own order.
        </span>
      </label>

      <label className="text-sm">
        Min app version
        <input value={form.min_app_version ?? ""}
          onChange={(e) => setForm({ ...form, min_app_version: e.target.value || null })}
          placeholder="4.0.0" className="mt-1 w-full rounded border px-3 py-2 text-sm" />
      </label>
      <label className="text-sm">
        Max app version
        <input value={form.max_app_version ?? ""}
          onChange={(e) => setForm({ ...form, max_app_version: e.target.value || null })}
          placeholder="(none)" className="mt-1 w-full rounded border px-3 py-2 text-sm" />
      </label>

      {/* ── Targeting signals (027). Every field is optional; blank means "no constraint". ── */}
      <h3 className="mt-2 font-headline text-xs font-semibold uppercase tracking-wide text-secondary md:col-span-2">
        Targeting
      </h3>

      <label className="text-sm">
        Min build number
        <input data-testid="cond-min-build" inputMode="numeric" value={form.min_build}
          onChange={(e) => set({ min_build: e.target.value })} placeholder="142" className={INPUT} />
      </label>
      <label className="text-sm">
        Max build number
        <input data-testid="cond-max-build" inputMode="numeric" value={form.max_build}
          onChange={(e) => set({ max_build: e.target.value })} placeholder="(none)" className={INPUT} />
      </label>

      <label className="text-sm">
        Min OS version
        <input data-testid="cond-min-os" value={form.min_os_version}
          onChange={(e) => set({ min_os_version: e.target.value })} placeholder="13" className={INPUT} />
      </label>
      <label className="text-sm">
        Max OS version
        <input data-testid="cond-max-os" value={form.max_os_version}
          onChange={(e) => set({ max_os_version: e.target.value })} placeholder="(none)" className={INPUT} />
      </label>

      <label className="text-sm">
        Countries
        <input data-testid="cond-countries" value={form.countries}
          onChange={(e) => set({ countries: e.target.value })} placeholder="IN, US" className={INPUT} />
        <span className={HINT}>Two-letter codes, comma-separated. Read from the device region.</span>
      </label>
      <label className="text-sm">
        Languages
        <input data-testid="cond-languages" value={form.languages}
          onChange={(e) => set({ languages: e.target.value })} placeholder="en, pt-BR" className={INPUT} />
        <span className={HINT}>&ldquo;en&rdquo; matches any English locale; &ldquo;pt-BR&rdquo; only Brazilian Portuguese.</span>
      </label>

      <label className="text-sm">
        First opened after
        <input data-testid="cond-first-open-after" type="date" value={form.first_open_after}
          onChange={(e) => set({ first_open_after: e.target.value })} className={INPUT} />
      </label>
      <label className="text-sm">
        First opened before
        <input data-testid="cond-first-open-before" type="date" value={form.first_open_before}
          onChange={(e) => set({ first_open_before: e.target.value })} className={INPUT} />
      </label>

      <label className="text-sm">
        Active from
        <input data-testid="cond-starts-at" type="datetime-local" value={form.starts_at}
          onChange={(e) => set({ starts_at: e.target.value })} className={INPUT} />
      </label>
      <label className="text-sm">
        Active until
        <input data-testid="cond-ends-at" type="datetime-local" value={form.ends_at}
          onChange={(e) => set({ ends_at: e.target.value })} className={INPUT} />
        <span className={HINT}>Your local time; stored in UTC. The window is checked at every fetch.</span>
      </label>

      <label className="text-sm md:col-span-2">
        Random percentage of devices
        <div className="mt-1 flex items-center gap-3">
          <input data-testid="cond-percentile" type="range" min={0} max={100}
            value={form.percentile === "" ? 100 : Number(form.percentile)}
            onChange={(e) => set({ percentile: e.target.value === "100" ? "" : e.target.value })}
            className="flex-1" />
          <span className="w-24 text-right font-mono text-xs">
            {form.percentile === "" ? "everyone" : `${form.percentile}%`}
          </span>
        </div>
        <span className={HINT}>
          Stable per device and per parameter — raising it only adds devices, it never reshuffles them.
        </span>
      </label>

      <fieldset className="text-sm md:col-span-2" data-testid="cond-signals">
        <legend>Custom signals</legend>
        <span className={HINT}>
          Values your app sends with <code className="font-mono">setCustomSignals</code>. Every row must hold.
        </span>
        {form.signals.map((s, i) => (
          <div key={i} className="mt-2 flex gap-2">
            <input aria-label="Signal key" value={s.key} placeholder="tier"
              onChange={(e) => set({ signals: form.signals.map((x, j) => j === i ? { ...x, key: e.target.value } : x) })}
              className="w-1/3 rounded border px-2 py-1.5 text-sm" />
            <select aria-label="Operator" value={s.op}
              onChange={(e) => set({ signals: form.signals.map((x, j) => j === i ? { ...x, op: e.target.value as SignalOp } : x) })}
              className="rounded border px-2 py-1.5 text-sm">
              {SIGNAL_OPS.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
            </select>
            <input aria-label="Signal value" value={s.value} placeholder={s.op === "in" ? "gold, silver" : "pro"}
              onChange={(e) => set({ signals: form.signals.map((x, j) => j === i ? { ...x, value: e.target.value } : x) })}
              className="flex-1 rounded border px-2 py-1.5 text-sm" />
            <button type="button" aria-label="Remove signal" onClick={() => set({ signals: form.signals.filter((_, j) => j !== i) })}
              className="px-2 text-secondary hover:text-error">×</button>
          </div>
        ))}
        <button type="button" data-testid="cond-add-signal"
          onClick={() => set({ signals: [...form.signals, { key: "", op: "eq", value: "" }] })}
          className="mt-2 text-xs font-semibold text-primary hover:underline">
          + Add signal
        </button>
      </fieldset>

      {err &&<p className="text-sm text-error md:col-span-2" role="alert" data-testid="condition-error">{err}</p>}

      <div className="flex gap-2 md:col-span-2">
        <button disabled={busy} data-testid="save-condition"
          className="rounded bg-primary px-4 py-2 text-sm font-semibold text-on_primary disabled:opacity-50">
          {busy ? "Saving…" : "Create condition"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-secondary hover:underline">
          Cancel
        </button>
      </div>
    </form>
  )
}

export function DeleteConditionButton({
  appId, conditionId, name, usedBy,
}: { appId: string; conditionId: string; name: string; usedBy: number }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  if (!confirming) {
    return (
      <button onClick={() => setConfirming(true)} className="text-xs text-secondary hover:text-error hover:underline">
        Delete
      </button>
    )
  }

  return (
    <span className="inline-flex items-center gap-2 text-xs">
      {/* Naming the consequence. Deleting a condition cascades to every override using it,
          which is correct — an override whose condition is gone can never match — but an
          operator deleting "iOS users" should know they are removing values from N parameters. */}
      <span className="text-on_error_container">
        {usedBy > 0
          ? `Delete "${name}" and its override${usedBy === 1 ? "" : "s"} on ${usedBy} parameter${usedBy === 1 ? "" : "s"}?`
          : `Delete "${name}"?`}
      </span>
      <button disabled={busy}
        onClick={async () => { setBusy(true); await deleteCondition(appId, conditionId); router.refresh() }}
        className="rounded bg-error px-2 py-1 text-white disabled:opacity-50">
        Delete
      </button>
      <button onClick={() => setConfirming(false)} className="text-secondary hover:underline">Cancel</button>
    </span>
  )
}
