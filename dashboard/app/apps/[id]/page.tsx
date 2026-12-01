// Cloudflare Pages via @cloudflare/next-on-pages runs every dynamic route in the Workers
// edge runtime, and the build REFUSES any non-static route that has not opted in. This is
// not a preference — without it the deploy fails listing this file.
export const runtime = "edge"

import Link from "next/link"
import { currentEnvironment } from "@/lib/current-environment"
import { requireUser } from "@/lib/require-user"
import { ImpressionChart, type DayCount } from "@/components/ImpressionChart"
import { dayList, loadMetrics, series } from "@/lib/metrics"

export default async function AppOverviewPage({ params }: { params: { id: string } }) {
  const { supabase } = await requireUser()

  const { data: app } = await supabase
    .from("app")
    .select("id, slug, display_name, platforms")
    .eq("id", params.id)
    .maybeSingle()

  // A missing row here means the policy filtered it — the app does not exist for this
  // caller. Saying so without distinguishing "gone" from "not yours" is deliberate: the
  // alternative is an existence oracle over another tenant's ids.
  if (!app) {
    return (
      <main className="mx-auto max-w-3xl p-6">
        <h1 className="text-xl font-semibold">Not found</h1>
        <p className="mt-2 text-sm text-secondary">
          No app with that id is available to you.
        </p>
        <Link href="/" className="mt-4 inline-block text-sm text-on_surface_variant hover:underline">
          ← all apps
        </Link>
      </main>
    )
  }

  const env = currentEnvironment()
  const [{ count: activeCount }, { count: keyCount }, { count: templateCount }, { rows, dau }] =
    await Promise.all([
      supabase.from("config").select("id", { count: "exact", head: true })
        .eq("app_id", params.id).eq("environment", env).eq("is_enabled", true),
      supabase.from("app_key").select("id", { count: "exact", head: true })
        .eq("app_id", params.id).is("revoked_at", null),
      supabase.from("template").select("id", { count: "exact", head: true })
        .eq("app_id", params.id),
      // 7-day range loads 14 days (current + previous window) — exactly the chart's span.
      loadMetrics(supabase, 7, { appIds: [params.id], environment: env }),
    ])

  // From 06's daily rollups. The old query read `impression.created_at`, a column the table has
  // never had, so this chart could not show real data.
  const points = series(rows, dau, dayList(14, new Date()))
  const chart: DayCount[] = points.some((p) => p.impressions > 0)
    ? points.map((p) => ({ day: p.day.slice(5), count: p.impressions }))
    : []

  return (
    <main className="mx-auto max-w-4xl p-6">
      <Link href="/" className="text-sm text-secondary hover:underline">← all apps</Link>
      <h1 className="mt-2 text-xl font-semibold">{app.display_name}</h1>
      <p className="font-mono text-xs text-secondary">{app.slug}</p>

      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        <Link href={`/apps/${params.id}/configs`} className="rounded border p-4 hover:border-outline">
          <p className="text-2xl font-semibold">{activeCount ?? 0}</p>
          <p className="text-xs text-secondary">active configs</p>
        </Link>
        <Link href={`/apps/${params.id}/keys`} className="rounded border p-4 hover:border-outline">
          <p className="text-2xl font-semibold">{keyCount ?? 0}</p>
          <p className="text-xs text-secondary">live keys</p>
        </Link>
        <Link href={`/apps/${params.id}/templates`} className="rounded border p-4 hover:border-outline">
          <p className="text-2xl font-semibold">{templateCount ?? 0}</p>
          <p className="text-xs text-secondary">custom templates</p>
        </Link>
      </div>

      <div className="mt-8 flex items-center justify-between">
        <h2 className="text-sm font-medium uppercase tracking-wide text-secondary">Impressions — last 14 days</h2>
        <Link href={`/apps/${params.id}/analytics`} className="text-sm text-primary hover:underline">Full analytics →</Link>
      </div>
      <div className="mt-3"><ImpressionChart data={chart} /></div>
    </main>
  )
}
