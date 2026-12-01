import Link from "next/link"
import { requireUser } from "@/lib/require-user"
import { Empty, Hero, Panel, StatCards, Th } from "@/components/Surface"
import { auditDiff, auditSummary, type AuditOp } from "@/lib/audit-diff"

type AuditRow = {
  id: number
  table_name: string
  op: AuditOp
  actor: string | null
  via: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  at: string
}

const PAGE = 50

const TABLES: { value: string; label: string }[] = [
  { value: "", label: "Everything" },
  { value: "parameter", label: "Parameters" },
  { value: "parameter_value", label: "Overrides" },
  { value: "condition", label: "Conditions" },
  { value: "config", label: "Configs" },
  { value: "config_version", label: "Publishes" },
  { value: "app_key", label: "Keys" },
  { value: "app_settings", label: "SDK settings" },
  { value: "app_member", label: "Members" },
  { value: "app_invitation", label: "Invitations" },
  { value: "template", label: "Templates" },
]

const OP_STYLE: Record<AuditOp, string> = {
  INSERT: "bg-tertiary_container text-on_tertiary_container",
  UPDATE: "bg-warning_container text-on_warning_container",
  DELETE: "bg-error_container text-on_error_container",
}

const show = (v: unknown) => (v === undefined ? "—" : JSON.stringify(v))

/**
 * Who changed what, and through which path — every mutation the 031 trigger recorded for this
 * app, newest first. Read-only by construction: audit_log has no write grant for any client.
 */
export default async function AuditPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ table?: string; via?: string; page?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { supabase } = await requireUser()
  const page = Math.max(0, Number(searchParams.page ?? 0) || 0)
  const table = TABLES.some((t) => t.value === searchParams.table) ? searchParams.table ?? "" : ""
  const via = ["dashboard", "api", "service"].includes(searchParams.via ?? "") ? searchParams.via! : ""

  let q = supabase.from("audit_log")
    .select("id, table_name, op, actor, via, before, after, at", { count: "exact" })
    .eq("app_id", params.id)
    .order("at", { ascending: false })
    .range(page * PAGE, page * PAGE + PAGE - 1)
  if (table) q = q.eq("table_name", table)
  if (via === "api") q = q.like("via", "api:%")
  else if (via) q = q.eq("via", via)
  const { data, count } = await q
  const rows = (data ?? []) as AuditRow[]

  const actorIds = [...new Set(rows.map((r) => r.actor).filter((a): a is string => !!a))]
  const { data: profiles } = actorIds.length
    ? await supabase.from("profile").select("user_id, email").in("user_id", actorIds)
    : { data: [] as { user_id: string; email: string }[] }
  const email = new Map((profiles ?? []).map((p) => [p.user_id, p.email]))

  const href = (patch: Record<string, string | number>) => {
    const sp = new URLSearchParams({ ...(table && { table }), ...(via && { via }), page: String(page), ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, String(v)])) })
    for (const [k, v] of [...sp]) if (v === "" || (k === "page" && v === "0")) sp.delete(k)
    const s = sp.toString()
    return `/apps/${params.id}/audit${s ? `?${s}` : ""}`
  }
  const total = count ?? rows.length

  return (
    <div className="p-6">
      <Hero
        eyebrow="Verify · Audit log"
        title={`${total} recorded change${total === 1 ? "" : "s"}`}
        subtitle="Every edit to this app's configuration — who made it, through the dashboard or an access token, and exactly what changed. Append-only."
      />

      <StatCards
        stats={[
          { label: "Changes", value: String(total), hint: table ? TABLES.find((t) => t.value === table)?.label : "all tables" },
          { label: "On this page", value: String(rows.length) },
          { label: "People", value: String(actorIds.length), hint: "on this page" },
          { label: "Through the API", value: String(rows.filter((r) => r.via.startsWith("api:")).length), hint: "on this page" },
        ]}
      />

      <div className="mt-6 flex flex-wrap items-center gap-2 text-sm" data-testid="audit-filters">
        {TABLES.map((t) => (
          <Link key={t.value} href={href({ table: t.value, page: 0 })}
            className={`rounded-full border px-3 py-1 ${t.value === table ? "border-primary bg-primary_container font-semibold text-on_primary_container" : "border-outline_variant hover:border-outline"}`}>
            {t.label}
          </Link>
        ))}
        <span className="mx-2 h-5 w-px bg-outline_variant" aria-hidden />
        {[["", "Any path"], ["dashboard", "Dashboard"], ["api", "API"], ["service", "Service"]].map(([v, l]) => (
          <Link key={v} href={href({ via: v, page: 0 })}
            className={`rounded-full border px-3 py-1 ${v === via ? "border-primary bg-primary_container font-semibold text-on_primary_container" : "border-outline_variant hover:border-outline"}`}>
            {l}
          </Link>
        ))}
      </div>

      <Panel title="Changes">
        {rows.length === 0 ? (
          <Empty>No changes recorded{table || via ? " for this filter" : " yet"}. Edits made from now on appear here.</Empty>
        ) : (
          <table className="w-full">
            <thead className="border-b border-outline_variant bg-surface_variant/50">
              <tr><Th>When</Th><Th>Who</Th><Th>Change</Th></tr>
            </thead>
            <tbody className="divide-y divide-outline_variant">
              {rows.map((r) => {
                const fields = auditDiff(r.op, r.before, r.after)
                return (
                  <tr key={r.id} data-testid="audit-row" className="align-top">
                    <td className="whitespace-nowrap px-5 py-3 text-sm text-on_surface_variant">
                      {new Date(r.at).toLocaleString()}
                    </td>
                    <td className="px-5 py-3 text-sm">
                      <span className="block">{r.actor ? email.get(r.actor) ?? r.actor.slice(0, 8) : "—"}</span>
                      <span className="mt-0.5 inline-block rounded bg-surface_variant px-1.5 py-0.5 font-mono text-[11px] text-on_surface_variant">
                        {r.via.startsWith("api:") ? "API token" : r.via}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-sm">
                      <details>
                        <summary className="cursor-pointer list-none">
                          <span className={`mr-2 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${OP_STYLE[r.op]}`}>{r.op}</span>
                          {auditSummary(r.table_name, r.op, r.before, r.after)}
                          <span className="ml-2 text-xs text-secondary">{fields.length} field{fields.length === 1 ? "" : "s"}</span>
                        </summary>
                        <table className="mt-2 w-full text-xs">
                          <tbody>
                            {fields.map((f) => (
                              <tr key={f.field} className="border-t border-outline_variant/60">
                                <td className="py-1 pr-3 font-mono text-secondary">{f.field}</td>
                                <td className="py-1 pr-3 font-mono text-on_error_container line-through decoration-error/40">{r.op === "INSERT" ? "" : show(f.before)}</td>
                                <td className="py-1 font-mono text-on_tertiary_container">{r.op === "DELETE" ? "" : show(f.after)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </details>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </Panel>

      <div className="mt-4 flex items-center justify-between text-sm">
        {page > 0 ? <Link href={href({ page: page - 1 })} className="text-primary hover:underline">← Newer</Link> : <span />}
        {(page + 1) * PAGE < total ? <Link href={href({ page: page + 1 })} className="text-primary hover:underline">Older →</Link> : <span />}
      </div>
    </div>
  )
}
