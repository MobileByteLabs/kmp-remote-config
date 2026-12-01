import { assert, assertEquals } from "jsr:@std/assert@1";
import { applyExperiments, assign, type SnapshotExperiment } from "./experiment.ts";

const exp = (id: string, traffic = 100, weights = [5000, 5000], mode = "ab"): SnapshotExperiment => ({
  id, name: id, mode, traffic_percent: traffic, goal_event: "purchase", condition: null,
  variants: weights.map((w, i) => ({ id: `${id}-v${i}`, name: `v${i}`, is_control: i === 0, weight: w, values: { cta: `copy-${i}` } })),
});
const ids = Array.from({ length: 10_000 }, (_, i) => `device-${i}`);

Deno.test("same device → same variant, every time", () => {
  const e = exp("e1");
  const first = assign(e, "device-42")?.id;
  for (let i = 0; i < 1000; i++) assertEquals(assign(e, "device-42")?.id, first);
});

Deno.test("no device id → not enrolled", () => {
  assertEquals(assign(exp("e1"), null), null);
});

Deno.test("a 50/50 split of 10 000 devices lands within ±2%", () => {
  const e = exp("e1");
  const v0 = ids.filter((d) => assign(e, d)?.name === "v0").length;
  assert(Math.abs(v0 - 5000) <= 200, `v0 got ${v0}`);
});

Deno.test("raising traffic 10% → 20% only adds devices", () => {
  const at10 = new Set(ids.filter((d) => assign(exp("e1", 10), d)));
  const at20 = new Set(ids.filter((d) => assign(exp("e1", 20), d)));
  for (const d of at10) assert(at20.has(d), `${d} left the experiment when traffic grew`);
  assert(Math.abs(at10.size - 1000) <= 150 && Math.abs(at20.size - 2000) <= 200, `${at10.size} / ${at20.size}`);
});

Deno.test("enrolled devices keep their variant when traffic grows", () => {
  for (const d of ids.slice(0, 2000)) {
    const a = assign(exp("e1", 10), d);
    if (a) assertEquals(assign(exp("e1", 50), d)?.id, a.id);
  }
});

Deno.test("two experiments assign independently", () => {
  const a = exp("e1"), b = exp("e2");
  const both = ids.filter((d) => assign(a, d)?.name === "v0" && assign(b, d)?.name === "v0").length;
  assert(Math.abs(both - 2500) <= 200, `joint v0/v0 ${both}`);
});

Deno.test("bandit allocation overrides the configured weights", () => {
  const e = exp("e1", 100, [5000, 5000], "bandit");
  const v1 = ids.filter((d) => assign(e, d, { "e1-v0": 1000, "e1-v1": 9000 })?.name === "v1").length;
  assert(Math.abs(v1 - 9000) <= 200, `v1 got ${v1}`);
});

Deno.test("applyExperiments overlays the variant and reports which keys came from where", () => {
  const params = { cta: "Buy", other: 1 };
  const { parameters, experimentKeys } = applyExperiments(params, [exp("e1")], { device: "device-1", platform: "android" });
  const k = experimentKeys[0];
  assertEquals(k.experiment_id, "e1");
  assertEquals(k.keys, ["cta"]);
  assertEquals(parameters.cta, k.variant_id === "e1-v0" ? "copy-0" : "copy-1");
  assertEquals(parameters.other, 1);
  assertEquals(params.cta, "Buy", "the input is not mutated");
});

Deno.test("a condition that does not match leaves the device out", () => {
  const e = { ...exp("e1"), condition: { predicate: { platforms: ["ios"] } } };
  const r = applyExperiments({ cta: "Buy" }, [e], { device: "device-1", platform: "android" });
  assertEquals(r.parameters.cta, "Buy");
  assertEquals(r.experimentKeys, []);
});

Deno.test("a key already claimed by an earlier experiment is not overridden", () => {
  const r = applyExperiments({ cta: "Buy" }, [exp("e1"), exp("e2")], { device: "device-1", platform: "android" });
  assertEquals(r.experimentKeys.length, 1);
});
