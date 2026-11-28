import { type Audience, conditionMatches, type Predicate } from "./condition.ts";

/** One parameter as a published snapshot stores it (config_version.parameters, migration 026/034). */
export interface SnapshotParameter {
  key: string;
  type?: string;
  default_value: unknown;
  group?: string | null;
  overrides?: { priority: number; value: unknown; condition: { id?: string; name?: string; predicate: Predicate } }[];
}

/**
 * The TS twin of SQL `resolve_parameters` (034): per parameter, the matching override with the LOWEST
 * priority wins, otherwise the default. The percentile bucket is seeded with `<app_id>:<key>` so one
 * device lands consistently per parameter. Held to SQL by contract/resolve-vectors.json.
 */
export function resolveSnapshot(
  appId: string,
  parameters: SnapshotParameter[],
  audience: Audience,
  nowMs: number = Date.now(),
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of parameters) {
    const a = { ...audience, bucket_seed: `${appId}:${p.key}` };
    const win = [...(p.overrides ?? [])]
      .sort((x, y) => x.priority - y.priority)
      .find((o) => conditionMatches(o.condition.predicate ?? {}, a, nowMs));
    out[p.key] = win ? win.value : p.default_value;
  }
  return out;
}
