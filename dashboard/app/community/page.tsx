export const runtime = "edge"

import { requireUser } from "@/lib/require-user"
import { loadAppList } from "@/lib/fleet"
import { Shell } from "@/components/Shell"
import { AdoptTemplateButton } from "@/components/AdoptTemplateButton"
import { LibraryBrowser } from "@/components/LibraryBrowser"

/**
 * The template library. Ready-made scenarios first — each opens the config form prefilled, and
 * nothing reaches devices until it is saved and published — then templates other operators share.
 */
export default async function CommunityPage() {
  const { user, supabase } = await requireUser()
  const [{ data: templates }, apps] = await Promise.all([
    supabase.from("template")
      .select("id, display_name, description, renders_ui, allowed_displays, author_label, shared_at")
      .eq("visibility", "community")
      .order("shared_at", { ascending: false }),
    loadAppList(supabase),
  ])

  return (
    <Shell userEmail={user.email ?? null} apps={apps}>
      <div className="space-y-8 p-6">
        <header>
          <h1 className="font-display text-2xl font-bold tracking-tight">Template library</h1>
          <p className="mt-1 max-w-3xl text-sm text-secondary">
            Scenarios most apps meet — onboarding, upsells, updates, outages, legal notices, surveys — ready to adopt.
            Adding one opens it as a draft config you can reword and restyle; devices see nothing until you publish.
          </p>
        </header>

        <LibraryBrowser apps={apps.map((a) => ({ id: a.id, display_name: a.display_name }))} />

        <section>
          <h2 className="font-headline text-base font-semibold">Shared by operators</h2>
          <p className="mt-1 max-w-2xl text-sm text-secondary">
            Custom templates other operators chose to share. Adding one copies it into your app — your copy keeps working if
            its author withdraws it, and stays private unless you share it.
          </p>
          {!templates?.length ? (
            <p className="mt-4 rounded border border-dashed p-6 text-center text-sm text-secondary">
              None shared yet — share one of yours from an app&apos;s Templates page.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {templates.map((t) => (
                <li key={t.id} className="rounded-lg border border-outline_variant bg-surface p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="font-medium">{t.display_name}</p>
                      <p className="mt-0.5 text-sm text-secondary">{t.description}</p>
                      <p className="mt-1 text-xs text-secondary">
                        {t.author_label ? `by ${t.author_label}` : "no attribution"} · {t.renders_ui ? t.allowed_displays.join(" / ") : "value only"}
                      </p>
                    </div>
                    <div className="w-56 shrink-0"><AdoptTemplateButton templateId={t.id} apps={apps} /></div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Shell>
  )
}
