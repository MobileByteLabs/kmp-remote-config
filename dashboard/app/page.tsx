// Cloudflare Pages via @cloudflare/next-on-pages runs every dynamic route in the Workers
// edge runtime, and the build REFUSES any non-static route that has not opted in.
export const runtime = "edge"

import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { requireUser } from "@/lib/require-user"
import { loadFleet } from "@/lib/fleet"
import { LAST_APP_COOKIE, resolveLanding } from "@/lib/landing"
import { dayList, loadMetrics, series } from "@/lib/metrics"
import { Shell } from "@/components/Shell"
import { ProductPicker } from "@/components/ProductPicker"

/**
 * `/` lands on the product you used last, the only product, or a picker.
 *
 * The cookie is only a hint: the candidate list is what RLS lets this user select, so a
 * remembered product they have since lost access to falls through to the picker. With no
 * products the organisation dashboard owns the empty state.
 */
export default async function RootPage() {
  const { user, supabase } = await requireUser()
  const [{ data: apps }, { data: invites }] = await Promise.all([
    supabase.from("app").select("id"),
    supabase.rpc("my_invitations"),
  ])
  // Someone invited you: answer that first, whatever else you have.
  if ((invites ?? []).length > 0) redirect("/invitations")
  const landing = resolveLanding(cookies().get(LAST_APP_COOKIE)?.value, (apps ?? []).map((a) => a.id))
  if (landing.kind === "app") redirect(`/apps/${landing.id}`)
  if (landing.kind === "empty") redirect("/dashboard")

  const [fleet, { dau }] = await Promise.all([loadFleet(supabase), loadMetrics(supabase, 7)])
  const days = dayList(7, new Date())
  const products = fleet.map((a) => ({
    id: a.id, name: a.display_name, slug: a.slug, platforms: a.platforms, unpublished: a.unpublished,
    dau: series([], dau.filter((r) => r.app_id === a.id), days).map((p) => p.dau),
  }))

  return (
    <Shell userEmail={user.email ?? null} apps={fleet}>
      <div className="p-6">
        <h1 className="font-display text-2xl font-bold tracking-tight">Choose a product</h1>
        <p className="mb-5 mt-1 text-sm text-secondary">
          You&apos;ll land on the one you open next time. The organisation overview is on the{" "}
          <a href="/dashboard" className="text-primary hover:underline">dashboard</a>.
        </p>
        <ProductPicker products={products} />
      </div>
    </Shell>
  )
}
