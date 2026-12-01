import { requireUser } from "@/lib/require-user"
import { Hero } from "@/components/Surface"
import { AddPlatformForm, FingerprintEditor, RemovePlatformButton } from "@/components/PlatformControls"

const ICON: Record<string, string> = { android: "android", ios: "phone_iphone", desktop: "desktop_windows", web: "language" }

/**
 * Firebase's "Your apps": the packages, fingerprints and origins allowed to use this product's key.
 * A (platform, package) pair belongs to one product across every account, like a Play package name.
 */
export default async function PlatformsPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { supabase } = await requireUser()
  const [{ data: regs }, { data: keys }] = await Promise.all([
    supabase.from("app_platform").select("id, platform, bundle_id, cert_fingerprints, team_id, origins, created_at")
      .eq("app_id", params.id).order("platform"),
    supabase.from("app_key").select("bundle_id").eq("app_id", params.id).not("bundle_id", "is", null).limit(1),
  ])
  const list = regs ?? []

  return (
    <div className="space-y-6 p-6">
      <Hero
        eyebrow="Control plane · Platforms"
        title="Registered platforms"
        subtitle="Which apps may use this product's key — the package or bundle id per platform, Android signing fingerprints, allowed web origins."
      />

      <div className="flex gap-3 rounded-lg border border-outline_variant bg-surface p-4 text-sm text-on_surface_variant">
        <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden>shield</span>
        <div>
          <p>
            <strong className="text-on_surface">What this enforces.</strong> Requests from an unregistered package, an Android
            build signed with an unlisted certificate, or a web page on an unlisted origin are refused. A package id can be
            registered by one product only — another account trying to claim it is told it is not available.
          </p>
          <p className="mt-1">
            <strong className="text-on_surface">What it cannot.</strong> Package and fingerprint travel as request headers, so
            this stops another app from simply reusing your key — not a determined attacker who copies the headers as well. Web
            origins are set by the browser and hold. Proof that a request comes from your genuine binary needs attestation
            (Play Integrity / App Attest).
          </p>
        </div>
      </div>

      <section className="overflow-hidden rounded-lg border border-outline_variant bg-surface">
        <header className="border-b border-outline_variant px-5 py-3">
          <h2 className="font-headline text-sm font-semibold">Platforms ({list.length})</h2>
        </header>
        {list.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-secondary" data-testid="no-platforms">
            Nothing registered — any app holding the key is served. Register your packages below to lock it down.
          </p>
        ) : (
          <ul className="divide-y divide-outline_variant">
            {list.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-4 px-5 py-4" data-testid="platform-row">
                <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden>{ICON[r.platform]}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold capitalize">{r.platform}</p>
                  <p className="font-mono text-xs text-on_surface_variant">{r.bundle_id}</p>
                  {r.platform === "android" && (
                    r.cert_fingerprints.length
                      ? r.cert_fingerprints.map((f: string) => <p key={f} className="mt-1 break-all font-mono text-[11px] text-secondary">{f.length > 60 ? "SHA-256 " : "SHA-1 "}{f}</p>)
                      : <p className="mt-1 text-xs text-on_warning_container">No fingerprints — any signing certificate is accepted.</p>
                  )}
                  {r.platform === "ios" && r.team_id && <p className="mt-1 font-mono text-[11px] text-secondary">team {r.team_id}</p>}
                  {r.platform === "web" && (
                    <p className="mt-1 text-xs text-secondary">{r.origins.length ? r.origins.join(" · ") : "any origin"}</p>
                  )}
                  <FingerprintEditor id={r.id} platform={r.platform} bundleId={r.bundle_id} value={r.cert_fingerprints}
                    teamId={r.team_id} origins={r.origins} />
                </div>
                <RemovePlatformButton id={r.id} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-lg border border-outline_variant bg-surface p-5">
        <h2 className="mb-4 font-headline text-sm font-semibold">Register a platform</h2>
        <AddPlatformForm appId={params.id} defaultBundle={keys?.[0]?.bundle_id ?? ""} />
      </section>
    </div>
  )
}
