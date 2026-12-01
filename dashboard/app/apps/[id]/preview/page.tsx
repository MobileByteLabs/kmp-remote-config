import Link from "next/link"
import { TemplateMock } from "@/components/TemplateMock"

type PreviewItem = {
  id: string; template: string; display: string; priority?: number; renders_ui?: boolean
  is_dismissible?: boolean; payload?: Record<string, unknown>
}
import { currentEnvironment } from "@/lib/current-environment"
import { requireUser } from "@/lib/require-user"
import { resolvePreview } from "@/lib/resolve-preview"

/**
 * "What would this device receive right now?" — GOAL.md names this the single most useful
 * operator tool, and it was absent.
 *
 * The audience is read from the query string so a preview is a LINK. An operator reporting
 * "iOS 4.2 users see nothing" can paste a URL that reproduces it exactly, instead of
 * describing which boxes they filled in.
 */
export default async function PreviewPage(
  props: {
    params: Promise<{ id: string }>
    searchParams: Promise<Record<string, string | undefined>>
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { supabase } = await requireUser()

  const audience = {
    platform: searchParams.platform ?? "android",
    app_version: searchParams.app_version ?? "1.0.0",
    sdk_version: searchParams.sdk_version ?? "5.0.0",
    screen: searchParams.screen?.trim() ? searchParams.screen : null,
    device_id: searchParams.device_id?.trim() ? searchParams.device_id : "preview-device",
  }

  const result = await resolvePreview(supabase, params.id, audience, await currentEnvironment())

  return (
    <main className="mx-auto max-w-5xl p-6">
      <Link href={`/apps/${params.id}`} className="text-sm text-secondary hover:underline">← app</Link>
      <h1 className="mt-4 text-xl font-semibold">Device preview</h1>
      <p className="mt-1 text-sm text-secondary">
        Resolved from the published snapshot using the same code the edge function runs, so this
        cannot disagree with what devices actually receive.
      </p>

      <form className="mt-6 grid gap-3 rounded border p-4 md:grid-cols-5" data-testid="preview-form">
        <label className="text-sm">
          Platform
          <select name="platform" defaultValue={audience.platform}
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm">
            {["android", "ios", "web", "desktop", "wasm"].map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label className="text-sm">
          App version
          <input name="app_version" defaultValue={audience.app_version}
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm" />
        </label>
        <label className="text-sm">
          SDK version
          <input name="sdk_version" defaultValue={audience.sdk_version}
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm" />
        </label>
        <label className="text-sm">
          Screen
          <input name="screen" defaultValue={audience.screen ?? ""} placeholder="(none)"
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm" />
        </label>
        <label className="text-sm">
          Device id
          {/* Shown and editable because it decides ROLLOUT membership. An operator asking
              "why doesn't my phone get it?" needs to be able to paste their own id. */}
          <input name="device_id" defaultValue={audience.device_id}
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm" />
        </label>
        <div className="md:col-span-5">
          <button className="rounded bg-primary px-4 py-2 text-sm font-semibold text-on_primary" data-testid="preview-run">
            Resolve
          </button>
        </div>
      </form>

      <section className="mt-6">
        <h2 className="text-sm font-medium text-on_surface_variant">
          Configs {result.liveVersion ? `(from v${result.liveVersion})` : ""}
        </h2>
        {result.note && (
          // An empty result with no explanation reads as a broken page. Saying WHY it is empty
          // is the difference between a tool and a dead end.
          <p data-testid="preview-note" className="mt-2 rounded border border-dashed p-4 text-sm text-secondary">
            {result.note}
          </p>
        )}
        {result.configs.length > 0 && (() => {
          // What a FRESH install shows: the highest-priority config that draws UI. On a real
          // device, caps, dismissals and cooldowns can then hand the surface to the next one.
          const drawn = (result.configs as PreviewItem[]).filter((c) => c.renders_ui !== false && c.display !== "none")
            .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
          const [winner, ...queued] = drawn
          return (
            <div className="mt-3 grid gap-6 md:grid-cols-[auto,1fr]" data-testid="preview-device">
              {winner ? (
                <div>
                  <TemplateMock template={winner.template} display={winner.display} payload={winner.payload ?? {}} dismissible={winner.is_dismissible !== false} />
                  <p className="mt-2 text-center text-xs text-secondary">
                    {winner.template} · {winner.display} · priority {winner.priority ?? 0}
                  </p>
                </div>
              ) : (
                <p className="rounded border border-dashed p-6 text-sm text-secondary">Only value configs — nothing is drawn.</p>
              )}
              <div className="min-w-0">
                <p className="text-sm text-on_surface_variant">
                  A fresh install on <strong>{audience.platform} {audience.app_version}</strong> sees this first.
                  {queued.length > 0 && ` ${queued.length} more ${queued.length === 1 ? "is" : "are"} queued behind it — shown once it is dismissed, capped or cooling down.`}
                </p>
                {queued.length > 0 && (
                  <div className="mt-3 flex gap-3 overflow-x-auto pb-2">
                    {queued.map((c) => (
                      <div key={c.id} className="shrink-0">
                        <TemplateMock template={c.template} display={c.display} payload={c.payload ?? {}} size="sm" dismissible={c.is_dismissible !== false} />
                        <p className="mt-1 text-center text-[11px] text-secondary">{c.template} · p{c.priority ?? 0}</p>
                      </div>
                    ))}
                  </div>
                )}
                <details className="mt-4">
                  <summary className="cursor-pointer text-sm font-medium">Raw response ({result.configs.length} configs)</summary>
                  <pre data-testid="preview-configs"
                    className="mt-2 overflow-x-auto rounded bg-code_background p-4 font-mono text-xs text-code_on_background">
                    {JSON.stringify(result.configs, null, 2)}
                  </pre>
                </details>
              </div>
            </div>
          )
        })()}
      </section>

      <section className="mt-6">
        <h2 className="text-sm font-medium text-on_surface_variant">Parameters</h2>
        {Object.keys(result.parameters).length === 0 ? (
          <p className="mt-2 rounded border border-dashed p-4 text-sm text-secondary">
            No parameters defined for this app.
          </p>
        ) : (
          <pre data-testid="preview-parameters"
            className="mt-2 overflow-x-auto rounded bg-code_background p-4 font-mono text-xs text-code_on_background">
            {JSON.stringify(result.parameters, null, 2)}
          </pre>
        )}
      </section>
    </main>
  )
}
