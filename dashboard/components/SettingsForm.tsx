"use client"

import { useState, useTransition } from "react"
import { saveSettings } from "@/app/apps/[id]/settings/actions"
import { INTERVAL_PRESETS, SETTINGS_BOUNDS, validateSettings, type NumericSetting, type SettingsInput } from "@/lib/settings-validate"

const FIELDS: { key: NumericSetting; unit: string; hint: string }[] = [
  { key: "fetch_interval_seconds", unit: "s", hint: "How often devices check for a new version." },
  { key: "cache_ttl_seconds", unit: "s", hint: "How long a device may serve cached values offline." },
  { key: "max_retries", unit: "", hint: "Retries for a failed fetch." },
  { key: "backoff_base_seconds", unit: "s", hint: "First retry delay; doubles each attempt." },
]

/** Edits `app_settings`. Viewers get the same form, disabled. */
export function SettingsForm({ appId, environment, appName, initial, canEdit }: { appId: string; environment: string; appName: string; initial: SettingsInput; canEdit: boolean }) {
  const [s, setS] = useState<SettingsInput>(initial)
  // What the database holds now. Updated in place on save: a router.refresh() would re-suspend the
  // route (loading.tsx), remount this form and drop the confirmation.
  const [saved, setSaved] = useState<SettingsInput>(initial)
  const [confirmOff, setConfirmOff] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, start] = useTransition()
  const errors = validateSettings(s)
  const dirty = JSON.stringify(s) !== JSON.stringify(saved)

  const setNum = (k: NumericSetting, v: string) => setS({ ...s, [k]: v === "" ? NaN : Number(v) })
  const submit = () =>
    start(async () => {
      const r = await saveSettings(appId, environment, s)
      setMsg("ok" in r ? { ok: true, text: "Saved. Devices pick this up on their next fetch." } : { ok: false, text: r.error })
      if ("ok" in r) setSaved(s)
    })

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit() }} className="space-y-5" data-testid="settings-form">
      <fieldset disabled={!canEdit || pending} className="space-y-5">
        <div className={`flex items-center justify-between gap-4 rounded-lg border p-4 ${s.enabled ? "border-outline_variant bg-surface" : "border-error/40 bg-error_container"}`}>
          <div>
            <p className="font-semibold">{s.enabled ? "SDK enabled" : "Kill switch ON — SDK disabled"}</p>
            <p className="text-sm text-secondary">Turning this off makes every device stop applying remote values and fall back to defaults.</p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium">
            <input type="checkbox" role="switch" aria-label="SDK enabled" checked={s.enabled} className="h-5 w-5 accent-primary"
              onChange={(e) => (e.target.checked ? setS({ ...s, enabled: true }) : setConfirmOff(true))} />
            Enabled
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {FIELDS.map(({ key, unit, hint }) => (
            <label key={key} className="block text-sm font-medium">
              {SETTINGS_BOUNDS[key].label}{unit && <span className="text-secondary"> ({unit})</span>}
              <input type="number" name={key} min={SETTINGS_BOUNDS[key].min} max={SETTINGS_BOUNDS[key].max} step={1}
                value={Number.isNaN(s[key]) ? "" : s[key]} onChange={(e) => setNum(key, e.target.value)}
                aria-invalid={!!errors[key]}
                className={`mt-1 block w-full rounded-md border bg-surface px-3 py-2 ${errors[key] ? "border-error" : "border-outline_variant"}`} />
              {key === "fetch_interval_seconds" && (
                <span className="mt-1.5 flex flex-wrap gap-1.5">
                  {INTERVAL_PRESETS.map((p) => (
                    <button key={p.seconds} type="button" onClick={() => setS({ ...s, fetch_interval_seconds: p.seconds })}
                      className={`rounded-full border px-2.5 py-0.5 text-xs ${s.fetch_interval_seconds === p.seconds ? "border-primary bg-primary_container text-on_primary_container" : "border-outline_variant text-secondary"}`}>
                      {p.label}
                    </button>
                  ))}
                </span>
              )}
              <span className={`mt-1 block text-xs ${errors[key] ? "text-error" : "text-secondary"}`} role={errors[key] ? "alert" : undefined}>
                {errors[key] ?? hint}
              </span>
            </label>
          ))}
        </div>

        <label className="flex items-center justify-between gap-4 rounded-lg border border-outline_variant bg-surface p-4">
          <span>
            <span className="block font-semibold">Real-time updates</span>
            <span className="text-sm text-secondary">Push a refetch signal to connected devices the moment you publish.</span>
          </span>
          <input type="checkbox" role="switch" aria-label="Real-time updates" checked={s.realtime_enabled} className="h-5 w-5 accent-primary"
            onChange={(e) => setS({ ...s, realtime_enabled: e.target.checked })} />
        </label>
      </fieldset>

      <div className="flex items-center gap-3">
        {canEdit ? (
          <button disabled={!dirty || pending || Object.keys(errors).length > 0}
            className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-on_primary disabled:opacity-50">
            {pending ? "Saving…" : "Save settings"}
          </button>
        ) : (
          <p className="text-sm text-secondary" data-testid="read-only">Read-only — viewers can't change settings.</p>
        )}
        {msg && <p role="status" className={`text-sm ${msg.ok ? "text-tertiary" : "text-error"}`}>{msg.text}</p>}
      </div>

      {confirmOff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="kill-title">
          <div className="w-full max-w-md rounded-lg border-2 border-error bg-surface p-5 shadow-xl">
            <h2 id="kill-title" className="font-display text-lg font-bold text-error">Turn off {appName}?</h2>
            <p className="mt-2 text-sm text-on_surface_variant">
              Every device running <strong>{appName}</strong> ({environment}) stops applying remote config on its next fetch and serves
              in-app defaults until you turn it back on. Nothing is published or deleted.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmOff(false)} className="rounded-md px-3.5 py-2 text-sm font-medium text-secondary">Cancel</button>
              <button type="button" onClick={() => { setS({ ...s, enabled: false }); setConfirmOff(false) }}
                className="rounded-md bg-error px-3.5 py-2 text-sm font-semibold text-on_error">Turn off SDK</button>
            </div>
          </div>
        </div>
      )}
    </form>
  )
}
