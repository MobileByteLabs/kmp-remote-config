import { type Audience, conditionMatches, type Predicate } from "../_shared/condition.ts";
import { fnv1a } from "./rollout.ts";

/** A running experiment as published in config_version.experiments (migration 038). */
export interface SnapshotExperiment {
  id: string;
  name: string;
  mode: string;
  traffic_percent: number;
  goal_event: string;
  condition: { id?: string; name?: string; predicate: Predicate } | null;
  variants: { id: string; name: string; is_control: boolean; weight: number; values: Record<string, unknown> }[];
}

export interface ExperimentKey {
  experiment_id: string;
  variant_id: string;
  keys: string[];
}

/**
 * Which variant a device gets, or null when it is not enrolled. Deterministic per (experiment,
 * device). Enrollment and variant use INDEPENDENT hashes: raising traffic from 10% to 20% only adds
 * devices, and an enrolled device keeps its variant. `allocation` (bandit mode) replaces the
 * configured weights. No device id → not enrolled (an anonymous caller cannot be measured).
 */
export function assign(
  exp: SnapshotExperiment,
  deviceId: string | null,
  allocation?: Record<string, number>,
): SnapshotExperiment["variants"][number] | null {
  if (!deviceId || exp.variants.length === 0) return null;
  if (fnv1a(`${exp.id}:enroll:${deviceId}`) % 100 >= exp.traffic_percent) return null;
  const weights = exp.variants.map((v) => Math.max(0, allocation?.[v.id] ?? v.weight));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  let point = (fnv1a(`${exp.id}:variant:${deviceId}`) % 10_000) * total / 10_000;
  for (let i = 0; i < weights.length; i++) {
    if (point < weights[i]) return exp.variants[i];
    point -= weights[i];
  }
  return exp.variants[exp.variants.length - 1];
}

/**
 * Overlay the variant values of every running experiment this audience is in. Experiments apply in
 * snapshot order; a key an earlier experiment already set is left alone, so no key is ever served
 * by two experiments at once. Returns which keys each experiment set (the SDK reports exposure for them).
 */
export function applyExperiments(
  parameters: Record<string, unknown>,
  experiments: SnapshotExperiment[],
  audience: Audience,
  allocations: Record<string, Record<string, number>> = {},
  nowMs: number = Date.now(),
): { parameters: Record<string, unknown>; experimentKeys: ExperimentKey[] } {
  const out = { ...parameters };
  const claimed = new Set<string>();
  const experimentKeys: ExperimentKey[] = [];
  for (const e of experiments) {
    if (e.condition && !conditionMatches(e.condition.predicate ?? {}, audience, nowMs)) continue;
    const v = assign(e, audience.device ?? null, e.mode === "bandit" ? allocations[e.id] : undefined);
    if (!v) continue;
    const keys = Object.keys(v.values).filter((k) => k in out && !claimed.has(k));
    if (keys.length === 0) continue;
    for (const k of keys) { out[k] = v.values[k]; claimed.add(k); }
    experimentKeys.push({ experiment_id: e.id, variant_id: v.id, keys });
  }
  return { parameters: out, experimentKeys };
}
