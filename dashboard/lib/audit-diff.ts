/**
 * Field-level view of one audit_log row (migration 031), for the Audit page.
 */
export type AuditOp = "INSERT" | "UPDATE" | "DELETE"
export type FieldChange = { field: string; before?: unknown; after?: unknown }
type Row = Record<string, unknown> | null

// Bumped on every save; listing it would make every edit look like two.
const IGNORED = new Set(["updated_at"])

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** The fields an operation added, removed or changed — never the untouched ones. */
export function auditDiff(op: AuditOp, before: Row, after: Row): FieldChange[] {
  const fields = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
    .filter((f) => !IGNORED.has(f))
  if (op === "INSERT") return fields.map((f) => ({ field: f, after: after?.[f] }))
  if (op === "DELETE") return fields.map((f) => ({ field: f, before: before?.[f] }))
  return fields
    .filter((f) => !same(before?.[f], after?.[f]))
    .map((f) => ({ field: f, before: before?.[f], after: after?.[f] }))
}

const NOUN: Record<string, string> = {
  app: "app", app_member: "member", app_invitation: "invitation", app_key: "key",
  app_settings: "SDK settings", template: "template", config: "config", parameter: "parameter",
  parameter_value: "override", condition: "condition",
}
const VERB: Record<AuditOp, string> = { INSERT: "Added", UPDATE: "Edited", DELETE: "Deleted" }

/** One line a person can scan: "Edited parameter theme", "Published v12". */
export function auditSummary(table: string, op: AuditOp, before: Row, after: Row): string {
  const row = after ?? before ?? {}
  if (table === "config_version") return op === "INSERT" ? `Published v${row.version}` : `Version ${VERB[op].toLowerCase()}`
  const verb = op === "INSERT" && table !== "parameter_value" ? "Created" : op === "DELETE" ? "Deleted" : VERB[op]
  const name = row.key ?? row.name ?? row.slug ?? row.email ?? row.template_id ?? row.label ?? ""
  return `${verb} ${NOUN[table] ?? table}${name ? ` ${String(name)}` : ""}`
}
