import Link from "next/link"
import { requireUser } from "@/lib/require-user"
import { currentEnvironment } from "@/lib/current-environment"
import { Empty, Hero, Panel, Th } from "@/components/Surface"
import { NewExperimentForm } from "@/components/ExperimentControls"
import { RECIPES } from "@/lib/library"

const CHIP: Record<string, string> = {
  draft: "bg-surface_variant text-on_surface_variant",
  running: "bg-tertiary_container text-on_tertiary_container",
  stopped: "bg-warning_container text-on_warning_container",
  rolled_out: "bg-secondary_container text-on_secondary_container",
}

export default async function ExperimentsPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ recipe?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const recipe = RECIPES.find((r) => r.id === searchParams.recipe)
  const { supabase } = await requireUser()
  const env = await currentEnvironment()
  const [{ data: exps }, { data: ps }, { data: cs }] = await Promise.all([
    supabase.from("experiment").select("id, name, status, mode, traffic_percent, goal_event, started_at, created_at")
      .eq("app_id", params.id).eq("environment", env).order("created_at", { ascending: false }),
    supabase.from("parameter").select("key, type, default_value").eq("app_id", params.id).eq("environment", env).order("key"),
    supabase.from("condition").select("id, name").eq("app_id", params.id).eq("environment", env).order("name"),
  ])
  const rows = exps ?? []
  return (
    <div className="p-6">
      <Hero
        eyebrow={`Grow · Experiments · ${env}`}
        title={`${rows.filter((e) => e.status === "running").length} running`}
        subtitle="Split an audience between parameter values and measure a goal event. Starting, stopping and rolling out each publish a new version, so an experiment never changes what devices get without passing the publish gate."
        aside={<NewExperimentForm appId={params.id} params={ps ?? []} conditions={cs ?? []} recipe={recipe} />}
      />
      <Panel title="Experiments">
        {rows.length === 0 ? <Empty>No experiments yet. Create one to compare two values of a parameter.</Empty> : (
          <table className="w-full">
            <thead className="border-b border-outline_variant bg-surface_variant/50">
              <tr><Th>Name</Th><Th>Status</Th><Th>Mode</Th><Th>Traffic</Th><Th>Goal</Th><Th>Started</Th></tr>
            </thead>
            <tbody className="divide-y divide-outline_variant">
              {rows.map((e) => (
                <tr key={e.id} data-testid="experiment-row" className="hover:bg-surface_variant/40">
                  <td className="px-5 py-3"><Link className="font-medium text-primary hover:underline" href={`/apps/${params.id}/experiments/${e.id}`}>{e.name}</Link></td>
                  <td className="px-5 py-3"><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${CHIP[e.status]}`}>{e.status.replace("_", " ")}</span></td>
                  <td className="px-5 py-3 text-sm">{e.mode === "ab" ? "A/B" : "Bandit"}</td>
                  <td className="px-5 py-3 text-sm">{e.traffic_percent}%</td>
                  <td className="px-5 py-3 font-mono text-xs">{e.goal_event}</td>
                  <td className="px-5 py-3 text-sm text-on_surface_variant">{e.started_at ? new Date(e.started_at).toLocaleDateString() : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  )
}
