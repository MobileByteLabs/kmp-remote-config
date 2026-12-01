import { requireUser } from "@/lib/require-user"
import { ENVIRONMENTS } from "@/lib/environment"
import { getPublishStatus } from "@/lib/publish-status"
import { Hero, Panel } from "@/components/Surface"
import { PromoteButton } from "@/components/PromoteButton"

/**
 * dev → staging → prod for this product (migration 034). Each environment has its own drafts,
 * published versions, SDK settings and keys; a device reads the environment its key targets.
 */
export default async function EnvironmentsPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { supabase } = await requireUser()

  const rows = await Promise.all(ENVIRONMENTS.map(async (env) => {
    const [status, latest, params_, conds, keys] = await Promise.all([
      getPublishStatus(supabase, params.id, env),
      supabase.from("config_version").select("version, published_at").eq("app_id", params.id).eq("environment", env)
        .order("version", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("parameter").select("id", { count: "exact", head: true }).eq("app_id", params.id).eq("environment", env),
      supabase.from("condition").select("id", { count: "exact", head: true }).eq("app_id", params.id).eq("environment", env),
      supabase.from("app_key").select("id", { count: "exact", head: true }).eq("app_id", params.id)
        .eq("target_environment", env).is("revoked_at", null),
    ])
    return {
      env, staged: status.staged.length, live: latest.data?.version ?? null, at: latest.data?.published_at ?? null,
      parameters: params_.count ?? 0, conditions: conds.count ?? 0, keys: keys.count ?? 0,
    }
  }))

  return (
    <div className="p-6">
      <Hero
        eyebrow="Ship · Environments"
        title="dev → staging → prod"
        subtitle="Each environment has its own drafts, versions, SDK settings and keys. Build in dev, promote to staging to verify, promote to prod to ship. Promotion copies drafts; publishing is always a separate step."
      />
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {rows.map((r, i) => (
          <Panel key={r.env} title={r.env.toUpperCase()}>
            <dl data-testid={`env-card-${r.env}`} className="grid grid-cols-2 gap-y-2 p-5 text-sm">
              <dt className="text-secondary">Live version</dt><dd className="font-mono">{r.live ? `v${r.live}` : "never published"}</dd>
              <dt className="text-secondary">Published</dt><dd>{r.at ? new Date(r.at).toLocaleString() : "—"}</dd>
              <dt className="text-secondary">Staged changes</dt><dd className={r.staged ? "font-semibold text-warning" : ""}>{r.staged}</dd>
              <dt className="text-secondary">Parameters</dt><dd>{r.parameters}</dd>
              <dt className="text-secondary">Conditions</dt><dd>{r.conditions}</dd>
              <dt className="text-secondary">Active keys</dt><dd>{r.keys}</dd>
            </dl>
            {i < rows.length - 1 && (
              <div className="border-t border-outline_variant p-5">
                <PromoteButton appId={params.id} from={r.env} to={rows[i + 1].env} />
              </div>
            )}
          </Panel>
        ))}
      </div>
    </div>
  )
}
