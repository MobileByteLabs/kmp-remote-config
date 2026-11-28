import { getPublishStatus } from "@/lib/publish-status"

/**
 * The staged-change diff is what the unpublished pill counts and what the publish page shows.
 * Its failure mode is silent by construction: a field the diff does not compare is a change an
 * operator makes, sees no warning about, and publishes without reviewing.
 *
 * `rollout_percentage` is the sharpest case. It was omitted when Phase 05 added the column, so
 * taking a config from 10% to 100% — the most consequential single edit in this product — staged
 * nothing and the dashboard reported no pending changes.
 */

type Row = Record<string, unknown>

/** Minimal stand-in for the queries getPublishStatus issues (+ the parameter_snapshot rpc). */
function fakeSupabase(published: Row[] | null, drafts: Row[], params: { live?: Row[]; draft?: Row[] } = {}) {
  return {
    rpc: async () => ({ data: params.draft ?? [], error: null }),
    from(table: string) {
      const chain: Record<string, unknown> = {}
      const self = new Proxy(chain, {
        get(_t, prop) {
          if (prop === "maybeSingle") {
            return async () => ({
              data: published === null ? null : { version: 1, content: published, parameters: params.live ?? [] },
            })
          }
          if (prop === "order" && table === "config") {
            // The drafts query ends at .order(...), so resolve there.
            return () => Promise.resolve({ data: drafts })
          }
          if (prop === "then") return undefined
          return () => self
        },
      })
      return self
    },
  } as never
}

const base = {
  id: "c1",
  template_id: "announcement",
  payload: { title: "hello" },
  display: "dialog",
  priority: 0,
  is_enabled: true,
  rollout_percentage: 100,
}

test("an identical draft stages nothing", async () => {
  const { staged } = await getPublishStatus(fakeSupabase([base], [base]), "app-1")
  expect(staged).toHaveLength(0)
})

test("a rollout change stages as a modification", async () => {
  // The regression. Before rollout_percentage was compared, this returned [].
  const { staged } = await getPublishStatus(
    fakeSupabase([base], [{ ...base, rollout_percentage: 20 }]),
    "app-1",
  )
  expect(staged).toHaveLength(1)
  expect(staged[0].kind).toBe("modified")
  expect(staged[0].before).toMatchObject({ rollout_percentage: 100 })
  expect(staged[0].after).toMatchObject({ rollout_percentage: 20 })
})

test("a payload change stages", async () => {
  const { staged } = await getPublishStatus(
    fakeSupabase([base], [{ ...base, payload: { title: "edited" } }]),
    "app-1",
  )
  expect(staged).toHaveLength(1)
  expect(staged[0].kind).toBe("modified")
})

test("a config that is no longer an enabled draft stages as removed", async () => {
  // Disabling or deleting a config is a change devices will see, and the one most easily
  // forgotten before a publish — there is no row left to carry an updated_at.
  const { staged } = await getPublishStatus(fakeSupabase([base], []), "app-1")
  expect(staged).toHaveLength(1)
  expect(staged[0].kind).toBe("removed")
})

test("a brand-new draft stages as new", async () => {
  const { staged } = await getPublishStatus(fakeSupabase([], [base]), "app-1")
  expect(staged).toHaveLength(1)
  expect(staged[0].kind).toBe("new")
})

test("an app that has never published stages every enabled draft", async () => {
  const { staged, liveVersion } = await getPublishStatus(fakeSupabase(null, [base]), "app-1")
  expect(liveVersion).toBeNull()
  expect(staged).toHaveLength(1)
})

// ── migration 026: parameters are published too, so they must be staged too ──────────────────
// Before this, the diff compared configs only. With parameters now behind the publish gate, a
// parameter-only edit staged nothing, the Publish button stayed disabled (count < 1), and the
// change could never ship from the dashboard.

const cond = { id: "k1", name: "Android", predicate: { platforms: ["android"] } }
const param = {
  key: "max_upload_mb", type: "number", default_value: 10, description: "cap",
  overrides: [{ priority: 1, value: 50, condition: cond }],
}

test("an identical parameter snapshot stages nothing", async () => {
  const { staged } = await getPublishStatus(fakeSupabase([], [], { live: [param], draft: [param] }), "app-1")
  expect(staged).toHaveLength(0)
})

test("a parameter default change stages as a modified parameter", async () => {
  const { staged } = await getPublishStatus(
    fakeSupabase([], [], { live: [param], draft: [{ ...param, default_value: 20 }] }), "app-1")
  expect(staged).toHaveLength(1)
  expect(staged[0]).toMatchObject({ subject: "parameter", label: "max_upload_mb", kind: "modified" })
})

test("a condition predicate edit stages every parameter that uses it", async () => {
  const edited = { ...cond, predicate: { platforms: ["ios"] } }
  const { staged } = await getPublishStatus(
    fakeSupabase([], [], { live: [param], draft: [{ ...param, overrides: [{ ...param.overrides[0], condition: edited }] }] }),
    "app-1")
  expect(staged).toHaveLength(1)
})

test("renaming a condition or editing a description is not a device change", async () => {
  const renamed = { ...cond, name: "Android users" }
  const { staged } = await getPublishStatus(
    fakeSupabase([], [], {
      live: [param],
      draft: [{ ...param, description: "new words", overrides: [{ ...param.overrides[0], condition: renamed }] }],
    }), "app-1")
  expect(staged).toHaveLength(0)
})

test("a new and a deleted parameter both stage", async () => {
  const { staged } = await getPublishStatus(
    fakeSupabase([], [], { live: [param], draft: [{ ...param, key: "theme", type: "string", default_value: "dark" }] }),
    "app-1")
  expect(staged.map((s) => s.kind).sort()).toEqual(["new", "removed"])
})

// Found on the live history page 2026-11-28: scoping the forced-update config to
// max_app_version 0.9.9 was published as v7 and reported "no device-visible change", because
// the diff compared only template/payload/display/priority/rollout. Every field the edge function
// filters on is a device-visible change.
test.each([
  ["platforms", ["android"]], ["screens", ["home"]], ["min_app_version", "2.0.0"], ["max_app_version", "0.9.9"],
  ["starts_at", "2026-12-01T00:00:00Z"], ["ends_at", "2026-12-31T00:00:00Z"],
  ["is_dismissible", false], ["max_impressions", 3], ["cooldown_hours", 48],
])("a %s change stages", async (field, value) => {
  const { staged } = await getPublishStatus(fakeSupabase([base], [{ ...base, [field]: value }]), "app-1")
  expect(staged).toHaveLength(1)
  expect(staged[0].kind).toBe("modified")
})

test("moving a parameter between groups stages (getAll(group) reads it)", async () => {
  const { staged } = await getPublishStatus(
    fakeSupabase([], [], { live: [{ ...param, group: "ui" }], draft: [{ ...param, group: "limits" }] }), "app-1")
  expect(staged).toHaveLength(1)
})
