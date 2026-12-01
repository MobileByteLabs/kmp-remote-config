import { requireUser } from "@/lib/require-user"
import { SettingsForm } from "@/components/SettingsForm"
import { currentEnvironment } from "@/lib/current-environment"

/** SDK settings — served to devices on every fetch, no publish needed. */
export default async function SettingsPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { user, supabase } = await requireUser()
  // One settings row per environment (034) — this edits the one the environment switcher selects.
  const environment = await currentEnvironment()
  const [{ data: app }, { data: settings }, { data: member }] = await Promise.all([
    supabase.from("app").select("display_name, owner_id").eq("id", params.id).maybeSingle(),
    supabase.from("app_settings")
      .select("enabled, realtime_enabled, fetch_interval_seconds, cache_ttl_seconds, max_retries, backoff_base_seconds")
      .eq("app_id", params.id).eq("environment", environment).maybeSingle(),
    supabase.from("app_member").select("role").eq("app_id", params.id).eq("user_id", user.id).maybeSingle(),
  ])
  if (!app || !settings) {
    return <main className="p-6"><h1 className="text-xl font-semibold">Not found</h1></main>
  }
  // UI hint only — RLS (`app_settings_write`) is what actually refuses a viewer's update.
  const canEdit = app.owner_id === user.id || ["owner", "editor"].includes(member?.role ?? "")

  return (
    <main className="max-w-3xl space-y-5 p-6">
      <header>
        <h1 className="font-display text-2xl font-bold tracking-tight">SDK settings</h1>
        <p className="mt-1 text-sm text-secondary">How every device running {app.display_name} on <strong>{environment}</strong> fetches and caches config.</p>
      </header>
      <div className="flex gap-2 rounded-lg border border-outline_variant bg-surface p-3 text-sm text-on_surface_variant">
        <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden>info</span>
        These apply on each device&apos;s next fetch — they are not part of a published version and need no publish.
      </div>
      <SettingsForm appId={params.id} environment={environment} appName={app.display_name} initial={settings} canEdit={canEdit} />
    </main>
  )
}
