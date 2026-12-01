import { notFound } from "next/navigation"
import { requireUser } from "@/lib/require-user"
import { liftInterval, probToBeat, rng } from "@/lib/stats"
import { Hero, Panel, StatCards, Th } from "@/components/Surface"
import { ExperimentActions } from "@/components/ExperimentControls"
import { ExperimentChart, type ExperimentDay } from "@/components/ExperimentChart"

type Row = {
  variant_id: string; name: string; is_control: boolean; weight: number; allocated_weight: number | null
  exposed: number; converted: number; daily: { day: string; exposed: number; converted: number }[]
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`

export default async function ExperimentPage(props: { params: Promise<{ id: string; eid: string }> }) {
  const params = await props.params;
  const { supabase } = await requireUser()
  const [{ data: e }, { data: res, error }, { data: vs }] = await Promise.all([
    supabase.from("experiment").select("id, name, status, mode, traffic_percent, goal_event, started_at, stopped_at, environment, condition:condition_id(name)")
      .eq("id", params.eid).eq("app_id", params.id).maybeSingle(),
    supabase.rpc("experiment_results", { p_experiment: params.eid }),
    supabase.from("experiment_variant").select("id, values").eq("experiment_id", params.eid),
  ])
  if (!e || error) notFound()
  const rows = (res ?? []) as Row[]
  const control = rows.find((r) => r.is_control)
  const arm = (r: Row) => ({ conversions: r.converted, exposures: r.exposed })
  const stats = rows.map((r) => ({
    ...r,
    rate: r.exposed ? r.converted / r.exposed : 0,
    // Seeded, so a page refresh shows the same numbers for the same data.
    pBeat: control && !r.is_control ? probToBeat(arm(r), arm(control), rng(1)) : null,
    lift: control && !r.is_control && control.converted > 0 ? liftInterval(arm(r), arm(control), rng(2)) : null,
    values: (vs ?? []).find((v) => v.id === r.variant_id)?.values ?? {},
  }))
  const days = [...new Set(rows.flatMap((r) => r.daily.map((d) => d.day)))].sort()
  const chart: ExperimentDay[] = days.map((day) => Object.fromEntries([["day", day], ...rows.map((r) => {
    const d = r.daily.find((x) => x.day === day)
    return [r.name, d && d.exposed ? Number(((d.converted / d.exposed) * 100).toFixed(2)) : 0]
  })]) as ExperimentDay)
  const exposed = rows.reduce((a, r) => a + r.exposed, 0)
  const best = stats.filter((s) => s.pBeat !== null).sort((a, b) => (b.pBeat ?? 0) - (a.pBeat ?? 0))[0]

  return (
    <div className="p-6">
      <Hero
        eyebrow={`Experiment · ${e.environment} · ${e.mode === "ab" ? "A/B" : "Bandit"} · ${e.status.replace("_", " ")}`}
        title={e.name}
        subtitle={`Goal: ${e.goal_event} · ${e.traffic_percent}% of ${(e.condition as { name?: string } | null)?.name ?? "everyone"}`}
        aside={<ExperimentActions appId={params.id} id={e.id} status={e.status} variants={rows.map((r) => ({ variant_id: r.variant_id, name: r.name }))} />}
      />
      <StatCards stats={[
        { label: "Devices exposed", value: String(exposed) },
        { label: "Conversions", value: String(rows.reduce((a, r) => a + r.converted, 0)) },
        { label: "Best vs control", value: best?.pBeat != null ? pct(best.pBeat) : "—", hint: best ? `P(${best.name} beats control)` : "no data yet" },
        { label: "Started", value: e.started_at ? new Date(e.started_at).toLocaleDateString() : "not started" },
      ]} />
      <Panel title="Variants">
        <table className="w-full" data-testid="experiment-results">
          <thead className="border-b border-outline_variant bg-surface_variant/50">
            <tr><Th>Variant</Th><Th>Values</Th><Th>Split</Th><Th>Exposed</Th><Th>Converted</Th><Th>Rate</Th><Th>P(beat control)</Th><Th>Lift (95%)</Th></tr>
          </thead>
          <tbody className="divide-y divide-outline_variant">
            {stats.map((s) => (
              <tr key={s.variant_id} data-testid="variant-row">
                <td className="px-5 py-3 font-medium">{s.name}{s.is_control && <span className="ml-2 text-[11px] text-secondary">control</span>}</td>
                <td className="px-5 py-3 font-mono text-xs">{JSON.stringify(s.values)}</td>
                <td className="px-5 py-3 text-sm">{(((s.allocated_weight ?? s.weight)) / 100).toFixed(0)}%{s.allocated_weight != null && <span className="ml-1 text-[11px] text-secondary">bandit</span>}</td>
                <td className="px-5 py-3 text-sm">{s.exposed}</td>
                <td className="px-5 py-3 text-sm">{s.converted}</td>
                <td className="px-5 py-3 text-sm">{pct(s.rate)}</td>
                <td className="px-5 py-3 text-sm font-semibold">{s.pBeat == null ? "—" : pct(s.pBeat)}</td>
                <td className="px-5 py-3 text-sm">{s.lift ? `${pct(s.lift[0])} … ${pct(s.lift[1])}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel title="Daily conversion rate">
        <div className="p-5"><ExperimentChart data={chart} variants={rows.map((r) => r.name)} /></div>
      </Panel>
      <p className="mt-4 text-xs text-secondary">
        Bayesian: each variant&apos;s rate has a Beta posterior from its exposures and conversions. A common rule is to roll out
        when P(beat control) stays above 95%. Exposure is counted when the app reads a parameter the experiment set; a goal
        event counts only for devices already exposed.
      </p>
    </div>
  )
}
