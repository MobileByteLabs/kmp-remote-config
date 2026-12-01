import Link from "next/link"
import { requireUser } from "@/lib/require-user"
import { currentEnvironment } from "@/lib/current-environment"
import { Hero } from "@/components/Surface"
import { isServing, keyBadge, remaining } from "@/lib/key-display"
import { CopyKey, CreateKeyButton, RevokeKeyButton, RotateKeyButton } from "@/components/KeyRow"

type Key = {
  id: string; key: string; environment: string; target_environment: string | null; platform: string | null
  bundle_id: string | null; attestation_policy: string; revoked_at: string | null; expires_at: string | null
  replaced_by: string | null; created_at: string
}

/**
 * One key per environment, rotated rather than added to. The environment switcher picks which;
 * older keys (revoked, or rotated out and past their grace period) are kept below for the record.
 */
export default async function KeysPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { supabase } = await requireUser()
  const environment = await currentEnvironment()
  const { data } = await supabase
    .from("app_key")
    .select("id, key, environment, target_environment, platform, bundle_id, attestation_policy, revoked_at, expires_at, replaced_by, created_at")
    .eq("app_id", params.id)
    .order("created_at", { ascending: false })
  const keys = (data ?? []) as Key[]
  const here = keys.filter((k) => (k.target_environment ?? "prod") === environment)
  const serving = here.filter((k) => isServing(k))
  const current = serving.filter((k) => !k.replaced_by)
  const rotatingOut = serving.filter((k) => k.replaced_by)
  const history = here.filter((k) => !isServing(k))

  return (
    <div className="space-y-6 p-6">
      <Hero
        eyebrow="Control plane · Keys"
        title="Publishable key"
        subtitle={`The key your ${environment} builds ship with. One per environment — rotate it rather than issuing another.`}
      />

      <section className="rounded-lg border border-outline_variant bg-surface p-5" data-testid="current-key">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-headline text-base font-semibold">Current key · {environment}</h2>
            <p className="mt-1 max-w-2xl text-sm text-secondary">
              Publishable — it ships inside your app and is safe to show. What stops another app reusing it is the{" "}
              <Link href={`/apps/${params.id}/platforms`} className="text-primary hover:underline">platform registration</Link>.
            </p>
          </div>
          {current.length === 0 && <CreateKeyButton appId={params.id} environment={environment} />}
        </div>

        {current.map((k) => (
          <div key={k.id} className="mt-4 flex flex-wrap items-center gap-3 rounded-md bg-surface_variant/50 p-3">
            <code className="break-all font-mono text-sm" data-testid="key-value">{k.key}</code>
            <CopyKey value={k.key} />
            <span className="text-xs text-secondary">created {new Date(k.created_at).toLocaleDateString()}</span>
            <div className="ml-auto flex items-center gap-3">
              <RotateKeyButton keyId={k.id} />
              <RevokeKeyButton keyId={k.id} appId={params.id} />
            </div>
          </div>
        ))}
        {current.length > 1 && (
          <p className="mt-3 text-sm text-on_warning_container">
            {current.length} keys are active here (from before keys were one per environment). Rotate the one you ship and
            revoke the others once no build uses them.
          </p>
        )}

        {rotatingOut.map((k) => (
          <div key={k.id} className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-warning/30 bg-warning_container/60 p-3 text-sm"
            data-testid="rotating-key">
            <code className="break-all font-mono text-xs line-through decoration-1">{k.key}</code>
            <span className="text-on_warning_container">rotated · keeps working {remaining(k.expires_at!)}</span>
            <span className="ml-auto"><RevokeKeyButton keyId={k.id} appId={params.id} label="Stop it now" /></span>
          </div>
        ))}
      </section>

      <details className="rounded-lg border border-outline_variant bg-surface p-5">
        <summary className="cursor-pointer text-sm font-semibold">Revoked and expired ({history.length})</summary>
        {history.length === 0 ? (
          <p className="mt-3 text-sm text-secondary">None.</p>
        ) : (
          <table className="mt-3 w-full text-sm">
            <tbody className="divide-y divide-outline_variant">
              {history.map((k) => (
                <tr key={k.id}>
                  <td className="py-2 font-mono text-xs text-secondary line-through">{k.key}</td>
                  <td className="text-xs text-secondary">{keyBadge(k).label}</td>
                  <td className="text-xs text-secondary">{k.platform ?? "all platforms"}</td>
                  <td className="text-right text-xs text-secondary">
                    {new Date(k.revoked_at ?? k.expires_at ?? k.created_at).toLocaleDateString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </details>
    </div>
  )
}
