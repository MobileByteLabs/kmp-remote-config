"use client"

import { useMemo, useState } from "react"
import { TemplateMock } from "@/components/TemplateMock"
import { CATEGORIES, LIBRARY, RECIPES, type Category } from "@/lib/library"

type App = { id: string; display_name: string }

/** The scenario library: pick a category, preview it on a phone, add it to one of your apps. */
export function LibraryBrowser({ apps }: { apps: App[] }) {
  const [cat, setCat] = useState<Category | "All" | "Experiments">("All")
  const [q, setQ] = useState("")
  const [app, setApp] = useState(apps[0]?.id ?? "")
  const shown = useMemo(
    () => LIBRARY.filter((p) => (cat === "All" || p.category === cat) &&
      `${p.title} ${p.description} ${p.template}`.toLowerCase().includes(q.trim().toLowerCase())),
    [cat, q],
  )

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search scenarios" aria-label="Search scenarios"
          className="w-full max-w-xs rounded-md border border-outline_variant bg-surface px-3 py-2 text-sm" />
        {apps.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-secondary">
            Add to
            <select value={app} onChange={(e) => setApp(e.target.value)} className="rounded-md border border-outline_variant bg-surface px-2 py-1.5 text-on_surface">
              {apps.map((a) => <option key={a.id} value={a.id}>{a.display_name}</option>)}
            </select>
          </label>
        )}
      </div>
      <nav className="mt-3 flex flex-wrap gap-1.5" aria-label="Categories">
        {(["All", ...CATEGORIES, "Experiments"] as const).map((c) => (
          <button key={c} onClick={() => setCat(c)} aria-pressed={cat === c}
            className={`rounded-full border px-3 py-1 text-xs font-medium ${cat === c ? "border-primary bg-primary text-on_primary" : "border-outline_variant text-on_surface_variant hover:bg-surface_variant"}`}>
            {c}{c === "All" ? ` (${LIBRARY.length})` : c === "Experiments" ? ` (${RECIPES.length})` : ` (${LIBRARY.filter((p) => p.category === c).length})`}
          </button>
        ))}
      </nav>

      {cat === "Experiments" ? (
        <ul className="mt-5 grid gap-4 sm:grid-cols-2" data-testid="recipes">
          {RECIPES.map((r) => (
            <li key={r.id} className="rounded-lg border border-outline_variant bg-surface p-4">
              <p className="font-semibold">{r.title}</p>
              <p className="mt-1 text-sm text-secondary">{r.hypothesis}</p>
              <dl className="mt-3 grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-secondary">Parameter</dt><dd className="font-mono">{r.parameter}</dd>
                <dt className="text-secondary">Control</dt><dd className="font-mono">{r.control}</dd>
                <dt className="text-secondary">Treatment</dt><dd className="font-mono">{r.treatment}</dd>
                <dt className="text-secondary">Goal event</dt><dd className="font-mono">{r.goal}</dd>
              </dl>
              {app && (
                <a href={`/apps/${app}/experiments?recipe=${r.id}`}
                  className="mt-3 inline-block rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-on_primary">Set up experiment</a>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <ul className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="library">
          {shown.map((p) => (
            <li key={p.id} className="flex flex-col rounded-lg border border-outline_variant bg-surface p-4" data-testid="preset">
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold">{p.title}</p>
                <span className="shrink-0 rounded bg-surface_variant px-1.5 py-0.5 text-[10px] font-medium text-secondary">{p.category}</span>
              </div>
              <p className="mt-1 text-xs text-secondary">{p.description}</p>
              <div className="my-3"><TemplateMock template={p.template} display={p.display} payload={p.payload} size="sm" /></div>
              <p className="mt-auto font-mono text-[10px] text-secondary">{p.template} · {p.display}{p.advanced ? " · advanced" : ""}</p>
              {app ? (
                <a href={`/apps/${app}/configs/new?preset=${p.id}`} data-testid="add-preset"
                  className="mt-2 inline-flex items-center justify-center rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-on_primary">
                  Add to app
                </a>
              ) : (
                <p className="mt-2 text-xs text-secondary">Create an app to use this.</p>
              )}
            </li>
          ))}
          {shown.length === 0 && <li className="col-span-full py-8 text-center text-sm text-secondary">No scenario matches.</li>}
        </ul>
      )}
    </div>
  )
}
