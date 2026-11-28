import { assert } from "jsr:@std/assert@1";
import { liftInterval, probToBeat, rng, thompsonWeights } from "./stats.ts";

Deno.test("equal arms → P(beat) ≈ 0.5", () => {
  const p = probToBeat({ conversions: 100, exposures: 1000 }, { conversions: 100, exposures: 1000 }, rng(7));
  assert(Math.abs(p - 0.5) < 0.03, `${p}`);
});

Deno.test("120/1000 vs 100/1000 → P(beat) ≈ 0.92", () => {
  const p = probToBeat({ conversions: 120, exposures: 1000 }, { conversions: 100, exposures: 1000 }, rng(7));
  assert(Math.abs(p - 0.92) < 0.03, `${p}`);
});

Deno.test("lift interval brackets the observed lift", () => {
  const [lo, hi] = liftInterval({ conversions: 120, exposures: 1000 }, { conversions: 100, exposures: 1000 }, rng(7));
  assert(lo < 0.2 && 0.2 < hi && lo > -0.25 && hi < 0.75, `[${lo}, ${hi}]`);
});

Deno.test("Thompson weights favour the better arm, never below the floor, sum to 10000", () => {
  const w = thompsonWeights([{ conversions: 50, exposures: 1000 }, { conversions: 100, exposures: 1000 }], rng(3));
  assert(w[1] > 9000 && w[0] >= 500 && w[0] + w[1] === 10000, `${w}`);
});

Deno.test("a 5% vs 10% bandit converges: after 20 ticks the better arm holds > 70%", () => {
  const r = rng(11), truth = [0.05, 0.10];
  const arms = truth.map(() => ({ conversions: 0, exposures: 0 }));
  let weights = [5000, 5000];
  for (let tick = 0; tick < 20; tick++) {
    for (let i = 0; i < 500; i++) {          // 500 visitors per tick, routed by the current weights
      const a = r() * 10000 < weights[0] ? 0 : 1;
      arms[a].exposures++;
      if (r() < truth[a]) arms[a].conversions++;
    }
    weights = thompsonWeights(arms, r);
  }
  assert(weights[1] > 7000, `${weights}`);
});
