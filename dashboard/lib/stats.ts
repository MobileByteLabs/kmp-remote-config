// COPY of supabase/functions/_shared/stats.ts (Next cannot import outside its project). Both copies are held to the same
// known cases: __tests__/stats.test.ts here, stats_test.ts there. Change both together.
/**
 * Bayesian A/B statistics (rconfig-firebase-parity / 05). Each arm's conversion rate has a
 * Beta(1 + conversions, 1 + misses) posterior; comparisons are Monte Carlo over draws from it.
 * Pure TS, no runtime APIs — the edge bandit tick uses this file; dashboard/lib/stats.ts is a copy
 * held to the same known cases (equal arms ≈ 0.5; 120/1000 vs 100/1000 ≈ 0.92).
 */

export type Arm = { conversions: number; exposures: number };
export type Rand = () => number;

/** Seeded PRNG (mulberry32) — reproducible results for a given seed. */
export function rng(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(r: Rand): number {
  // Box–Muller
  let u = 0;
  while (u === 0) u = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

/** Gamma(shape, 1) — Marsaglia & Tsang (2000). */
function gamma(shape: number, r: Rand): number {
  if (shape < 1) return gamma(shape + 1, r) * Math.pow(r(), 1 / shape);
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do { x = normal(r); v = 1 + c * x; } while (v <= 0);
    v = v * v * v;
    const u = r();
    if (u < 1 - 0.0331 * x ** 4) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function betaSample(a: number, b: number, r: Rand): number {
  const x = gamma(a, r);
  return x / (x + gamma(b, r));
}

const posterior = (arm: Arm, r: Rand) =>
  betaSample(1 + arm.conversions, 1 + Math.max(0, arm.exposures - arm.conversions), r);

/** P(variant's true rate > control's). */
export function probToBeat(variant: Arm, control: Arm, r: Rand = Math.random, draws = 20_000): number {
  let wins = 0;
  for (let i = 0; i < draws; i++) if (posterior(variant, r) > posterior(control, r)) wins++;
  return wins / draws;
}

/** 95% interval of the relative lift (variant − control) / control. */
export function liftInterval(variant: Arm, control: Arm, r: Rand = Math.random, draws = 20_000): [number, number] {
  const lifts: number[] = [];
  for (let i = 0; i < draws; i++) {
    const c = posterior(control, r);
    lifts.push((posterior(variant, r) - c) / c);
  }
  lifts.sort((x, y) => x - y);
  return [lifts[Math.floor(draws * 0.025)], lifts[Math.floor(draws * 0.975)]];
}

/**
 * Thompson sampling: each arm's weight is its probability of being best, with a floor (default 5%)
 * so no arm is starved of the data that would let it recover. Basis points summing to 10000.
 */
export function thompsonWeights(arms: Arm[], r: Rand = Math.random, draws = 10_000, floor = 500): number[] {
  const best = arms.map(() => 0);
  for (let i = 0; i < draws; i++) {
    let top = 0, topV = -1;
    arms.forEach((a, j) => { const v = posterior(a, r); if (v > topV) { topV = v; top = j; } });
    best[top]++;
  }
  const free = 10_000 - floor * arms.length;
  const w = best.map((b) => floor + Math.floor((b / draws) * free));
  w[w.indexOf(Math.max(...w))] += 10_000 - w.reduce((x, y) => x + y, 0);
  return w;
}
