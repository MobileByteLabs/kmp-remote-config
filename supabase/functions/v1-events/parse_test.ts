import { assertEquals } from "jsr:@std/assert@1";
import { MAX_BATCH, parseEventBatch } from "./parse.ts";

Deno.test("accepts a well-formed batch", () => {
  const r = parseEventBatch({
    device_id: "d1",
    events: [{ event_id: "e1", config_id: "8afa967b-2e33-4774-89d1-46468d55c7d4", type: "impression" }],
  });
  assertEquals(r?.events.length, 1);
  assertEquals(r?.device_id, "d1");
});

Deno.test("rejects a batch with no device_id", () => {
  assertEquals(parseEventBatch({ events: [] }), null);
  assertEquals(parseEventBatch({ device_id: "   ", events: [] }), null);
});

// event_id is what makes retry dedupe possible at all: without it a retried impression is
// indistinguishable from a genuine second showing, and max_impressions becomes a lie.
Deno.test("rejects an event missing event_id", () => {
  assertEquals(
    parseEventBatch({ device_id: "d1", events: [{ config_id: "8afa967b-2e33-4774-89d1-46468d55c7d4", type: "impression" }] }),
    null,
  );
  assertEquals(
    parseEventBatch({ device_id: "d1", events: [{ event_id: "  ", config_id: "8afa967b-2e33-4774-89d1-46468d55c7d4", type: "impression" }] }),
    null,
  );
});

Deno.test("rejects an unknown event type", () => {
  assertEquals(
    parseEventBatch({ device_id: "d1", events: [{ event_id: "e", config_id: "8afa967b-2e33-4774-89d1-46468d55c7d4", type: "explode" }] }),
    null,
  );
});

Deno.test("accepts all four known event types", () => {
  for (const type of ["impression", "dismiss", "ack", "action"]) {
    const r = parseEventBatch({ device_id: "d1", events: [{ event_id: "e", config_id: "8afa967b-2e33-4774-89d1-46468d55c7d4", type }] });
    assertEquals(r?.events[0].type, type);
  }
});

Deno.test("caps batch size so one request cannot carry unbounded work", () => {
  const mk = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ event_id: `e${i}`, config_id: "8afa967b-2e33-4774-89d1-46468d55c7d4", type: "impression" }));
  assertEquals(parseEventBatch({ device_id: "d1", events: mk(MAX_BATCH) })?.events.length, MAX_BATCH);
  assertEquals(parseEventBatch({ device_id: "d1", events: mk(MAX_BATCH + 1) }), null);
});

Deno.test("rejects a non-object body", () => {
  assertEquals(parseEventBatch(null), null);
  assertEquals(parseEventBatch("nope"), null);
  assertEquals(parseEventBatch(42), null);
});

// ── 035: analytics kinds ─────────────────────────────────────────────────────────────────────
const ok = (e: Record<string, unknown>) => parseEventBatch({ device_id: "d1", events: [{ event_id: "e1", ...e }] });

Deno.test("fetch needs a known status", () => {
  assertEquals(ok({ type: "fetch", status: "success" })?.events[0], { event_id: "e1", type: "fetch", status: "success", at: null });
  assertEquals(ok({ type: "fetch", status: "maybe" }), null);
  assertEquals(ok({ type: "fetch" }), null);
});

Deno.test("activate and kill_switch carry no config", () => {
  assertEquals(ok({ type: "activate" })?.events[0].type, "activate");
  assertEquals(ok({ type: "kill_switch" })?.events[0].type, "kill_switch");
});

Deno.test("param_exposure needs a parameter key; experiment fields are optional", () => {
  assertEquals(ok({ type: "param_exposure", param_key: "theme" })?.events[0], {
    event_id: "e1", type: "param_exposure", param_key: "theme", experiment_id: null, variant_id: null, at: null,
  });
  assertEquals(ok({ type: "param_exposure" }), null);
  assertEquals(ok({ type: "param_exposure", param_key: "Bad Key" }), null);
});

Deno.test("custom needs a snake_case name and at most 10 primitive params", () => {
  assertEquals(ok({ type: "custom", name: "checkout_started", params: { cart: 3, vip: true } })?.events[0], {
    event_id: "e1", type: "custom", name: "checkout_started", params: { cart: 3, vip: true }, at: null,
  });
  assertEquals(ok({ type: "custom", name: "Checkout" }), null);
  assertEquals(ok({ type: "custom", name: "x", params: { nested: { a: 1 } } }), null);
  assertEquals(ok({ type: "custom", name: "x", params: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`p${i}`, i])) }), null);
});

Deno.test("UI kinds still require a config id", () => {
  assertEquals(ok({ type: "impression" }), null);
  assertEquals(ok({ type: "impression", config_id: "8afa967b-2e33-4774-89d1-46468d55c7d4" })?.events[0], { event_id: "e1", type: "impression", config_id: "8afa967b-2e33-4774-89d1-46468d55c7d4" });
});

Deno.test("a client timestamp is accepted only inside [now-7d, now+5m]", () => {
  const now = Date.now();
  assertEquals(typeof (ok({ type: "activate", at: now - 60_000 })?.events[0] as { at: string | null } | undefined)?.at, "string");
  assertEquals((ok({ type: "activate", at: now - 8 * 86_400_000 })?.events[0] as { at: string | null } | undefined)?.at, null);
  assertEquals((ok({ type: "activate", at: now + 3_600_000 })?.events[0] as { at: string | null } | undefined)?.at, null);
});

// One malformed uuid used to fail the whole batch's raw insert (the ::uuid cast throws), so ids
// are validated here, at the boundary, where a bad one rejects only its own batch with a 403.
Deno.test("uuid fields must be uuids", () => {
  const u = "8afa967b-2e33-4774-89d1-46468d55c7d4";
  assertEquals(ok({ type: "impression", config_id: "------" }), null);
  assertEquals(ok({ type: "impression", config_id: u })?.events.length, 1);
  assertEquals(ok({ type: "param_exposure", param_key: "theme", experiment_id: "nope" }), null);
  assertEquals(ok({ type: "param_exposure", param_key: "theme", experiment_id: u, variant_id: u })?.events.length, 1);
});
