import { requireUser } from "@/lib/require-user"
import { getPublishStatus } from "@/lib/publish-status"
import { loadAppList } from "@/lib/fleet"
import { Shell } from "@/components/Shell"
import { currentEnvironment } from "@/lib/current-environment"

export default async function AppLayout(
  props: {
    children: React.ReactNode
    params: Promise<{ id: string }>
  }
) {
  const params = await props.params;

  const {
    children
  } = props;

  const { user, supabase } = await requireUser()
  const environment = await currentEnvironment()

  const [{ data: app }, status, apps] = await Promise.all([
    supabase.from("app").select("display_name").eq("id", params.id).maybeSingle(),
    getPublishStatus(supabase, params.id, environment),
    loadAppList(supabase),
  ])

  return (
    <Shell
      userEmail={user.email ?? null}
      apps={apps}
      environment={environment}
      app={{
        id: params.id,
        name: app?.display_name ?? "App",
        liveVersion: status.liveVersion,
        stagedCount: status.staged.length,
      }}
    >
      {children}
    </Shell>
  )
}
