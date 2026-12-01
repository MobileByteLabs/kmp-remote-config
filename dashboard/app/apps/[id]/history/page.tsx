import Link from "next/link"
import { currentEnvironment } from "@/lib/current-environment"
import { requireUser } from "@/lib/require-user"
import { RollbackButton } from "@/components/PublishControls"
import { Empty, Hero, Panel, StatCards, Th } from "@/components/Surface"
import { diffConfigs, diffParameters, type StagedChange } from "@/lib/publish-status"

type VersionRow = {
  version: number
  published_at: string
  published_by: string | null
  rolled_back_from: number | null
  description: string | null
  content: unknown
  parameters: unknown
  experiments: unknown
}

/** How many entries a snapshot array carries — the one summary that needs no extra query. */
function entryCount(content: unknown): number {
  return Array.isArray(content) ? content.length : 0
}

const rows = (x: unknown) => (Array.isArray(x) ? x : []) as Record<string, unknown>[]

/** What a version changed against the one before it — the same diff the publish page uses. */
function changesSince(prev: VersionRow | undefined, v: VersionRow): StagedChange[] {
  return [
    ...diffConfigs(rows(prev?.content), rows(v.content)),
    ...diffParameters(rows(prev?.parameters), rows(v.parameters)),
    ...diffExperiments(rows(prev?.experiments), rows(v.experiments)),
  ]
}

/** A running experiment starting or ending changes what devices get, so it is a change too. */
function diffExperiments(before: Record<string, unknown>[], after: Record<string, unknown>[]): StagedChange[] {
  const ids = (xs: Record<string, unknown>[]) => new Map(xs.map((x) => [String(x.id), String(x.name)]))
  const a = ids(before), b = ids(after)
  const out: StagedChange[] = []
  for (const [id, name] of b) if (!a.has(id)) out.push({ id, kind: "new", subject: "experiment", label: name, before: null, after: null } as unknown as StagedChange)
  for (const [id, name] of a) if (!b.has(id)) out.push({ id, kind: "removed", subject: "experiment", label: name, before: null, after: null } as unknown as StagedChange)
  return out
}

const SIGN: Record<StagedChange["kind"], string> = { new: "+", modified: "~", removed: "−" }

export default async function HistoryPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { supabase } = await requireUser()

  const { data } = await supabase
    .from("config_version")
    .select("version, published_at, published_by, rolled_back_from, description, content, parameters, experiments")
    .eq("app_id", params.id)
    .eq("environment", await currentEnvironment())
    .order("version", { ascending: false })

  const versions = (data ?? []) as VersionRow[]
  const live = versions[0]?.version ?? null

  return (
    <div className="p-6">
      <Hero
        eyebrow="Activity · Version history"
        title={`${versions.length} published revision${versions.length === 1 ? "" : "s"}`}
        subtitle="An immutable audit trail. Every revision is retained, and a rollback publishes a new revision rather than erasing one."
      />

      <StatCards
        stats={[
          { label: "Live version", value: live ? `v${live}` : "—", hint: live ? "serving devices" : "never published" },
          { label: "Revisions", value: String(versions.length) },
          { label: "Rollbacks", value: String(versions.filter((v) => v.rolled_back_from !== null).length) },
          { label: "Live configs · parameters", value: `${entryCount(versions[0]?.content)} · ${entryCount(versions[0]?.parameters)}` },
        ]}
      />

      <Panel title="Version history">
        {versions.length === 0 ? (
          <Empty>Nothing published yet. Publishing takes a snapshot of every enabled config.</Empty>
        ) : (
        <table className="w-full">
          <thead className="border-b border-outline_variant bg-surface_variant/50">
            <tr><Th>Version</Th><Th>Published</Th><Th>Changes</Th><Th>Actions</Th></tr>
          </thead>
          <tbody className="divide-y divide-outline_variant">
            {versions.map((v, i) => (
              <tr key={v.version} data-testid="version-row" className="hover:bg-surface_variant/40">
                <td className="px-5 py-3">
                  <span className="font-mono text-sm font-semibold">v{v.version}</span>
                  {v.version === live && (
                    <span className="ml-2 rounded-full bg-tertiary_container px-2 py-0.5 text-[11px] font-semibold text-on_tertiary_container">
                      Live
                    </span>
                  )}
                  {v.rolled_back_from !== null && (
                    <span className="ml-2 rounded-full bg-secondary_container px-2 py-0.5 text-[11px] font-medium text-on_secondary_container">
                      rollback of v{v.rolled_back_from}
                    </span>
                  )}
                </td>
                <td className="px-5 py-3 text-sm text-on_surface_variant">
                  {new Date(v.published_at).toLocaleString()}
                </td>
                <td className="px-5 py-3 text-sm text-on_surface_variant" data-testid="version-changes">
                  {v.description && <p className="mb-1 text-on_surface">{v.description}</p>}
                  {(() => {
                    // versions is newest-first, so the previous version is the NEXT row.
                    const changes = changesSince(versions[i + 1], v)
                    if (changes.length === 0) return <span className="text-xs text-secondary">no device-visible change</span>
                    return (
                      <ul className="flex flex-wrap gap-1.5">
                        {changes.map((c) => (
                          <li key={c.id} className="rounded bg-surface_variant px-1.5 py-0.5 font-mono text-[11px]">
                            {SIGN[c.kind]} {c.subject === "parameter" ? c.label : (c.subject as string) === "experiment" ? `experiment ${c.label}` : `config ${c.label}`}
                          </li>
                        ))}
                      </ul>
                    )
                  })()}
                </td>
                <td className="px-5 py-3">
                  {/* No rollback on the live version: it is already what devices receive, so
                      the button would publish an identical snapshot and read as a no-op. */}
                  {v.version === live
                    ? <span className="text-xs text-secondary">current</span>
                    : <RollbackButton appId={params.id} version={v.version} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </Panel>

      <div className="mt-6 flex gap-3 rounded-lg border border-outline_variant bg-surface p-4 text-sm text-on_surface_variant">
        <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden>history</span>
        <p>
          <strong className="font-semibold text-on_surface">Rollback is forward-only.</strong>{" "}
          Rolling back to v3 publishes a <em>new</em> version carrying v3&apos;s content; the version
          being undone stays in this list. A history that erased its own mistakes could not answer
          what was live, and when.
        </p>
      </div>
    </div>
  )
}
