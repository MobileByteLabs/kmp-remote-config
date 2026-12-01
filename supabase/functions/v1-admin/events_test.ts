import { assertEquals } from "jsr:@std/assert@1";
import { normaliseServerEvents } from "./events.ts";

const EXP = "00000000-0000-4000-8000-000000000e01", VAR = "00000000-0000-4000-8000-000000000f01";

Deno.test("a backend's exposures and goal events pass, normalised by the /v1-events parser", () => {
  const out = normaliseServerEvents({
    app_id: "a", device_id: " user-1 ",
    events: [
      { event_id: "e1", type: "param_exposure", param_key: "cta_copy", experiment_id: EXP, variant_id: VAR },
      { event_id: "e2", type: "custom", name: "purchase", params: { plan: "pro" } },
    ],
  });
  assertEquals(out?.device_id, "user-1");
  assertEquals((out?.events as unknown[]).length, 2);
  assertEquals(out?.app_id, "a");
});

Deno.test("UI kinds, malformed events, empty and oversized batches are refused", () => {
  assertEquals(normaliseServerEvents({ device_id: "d", events: [{ event_id: "e", type: "impression", config_id: EXP }] }), null);
  assertEquals(normaliseServerEvents({ device_id: "d", events: [{ event_id: "e", type: "custom", name: "Bad Name" }] }), null);
  assertEquals(normaliseServerEvents({ device_id: "d", events: [{ type: "custom", name: "x" }] }), null);
  assertEquals(normaliseServerEvents({ device_id: "", events: [{ event_id: "e", type: "custom", name: "x" }] }), null);
  assertEquals(normaliseServerEvents({ device_id: "d", events: [] }), null);
  const many = Array.from({ length: 101 }, (_, i) => ({ event_id: `e${i}`, type: "custom", name: "x" }));
  assertEquals(normaliseServerEvents({ device_id: "d", events: many }), null);
  assertEquals(normaliseServerEvents(null), null);
});

Deno.test("only the plan-limit check_violation is passed through as a refusal", async () => {
  const { isPlanLimit } = await import("./events.ts");
  assertEquals(isPlanLimit({ code: "23514", message: "plan limit: your plan includes 5 app(s) and you own 5." }), true);
  assertEquals(isPlanLimit({ code: "23514", message: "new row violates check constraint" }), false);
  assertEquals(isPlanLimit({ code: "57014", message: "plan limit: timeout" }), false);
});
