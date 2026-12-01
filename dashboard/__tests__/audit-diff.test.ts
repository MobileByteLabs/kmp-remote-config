import { auditDiff, auditSummary } from "@/lib/audit-diff"

test("an update lists only the fields that changed, ignoring updated_at", () => {
  const d = auditDiff("UPDATE",
    { id: "p1", key: "max_uploads", default_value: 5, updated_at: "a" },
    { id: "p1", key: "max_uploads", default_value: 7, updated_at: "b" })
  expect(d).toEqual([{ field: "default_value", before: 5, after: 7 }])
})

test("an insert lists every field as added; a delete as removed", () => {
  expect(auditDiff("INSERT", null, { id: "x", key: "k" }).map((f) => f.field)).toEqual(["id", "key"])
  expect(auditDiff("DELETE", { id: "x", key: "k" }, null).every((f) => f.after === undefined)).toBe(true)
})

test("nested values compare by content, not identity", () => {
  expect(auditDiff("UPDATE", { predicate: { platforms: ["android"] } }, { predicate: { platforms: ["android"] } })).toEqual([])
})

test("summaries name the thing that changed", () => {
  expect(auditSummary("parameter", "UPDATE", { key: "theme" }, { key: "theme", default_value: "dark" })).toBe("Edited parameter theme")
  expect(auditSummary("config_version", "INSERT", null, { version: 12 })).toBe("Published v12")
  expect(auditSummary("condition", "DELETE", { name: "Android beta" }, null)).toBe("Deleted condition Android beta")
  expect(auditSummary("parameter_value", "INSERT", null, { priority: 1 })).toBe("Added override")
})
