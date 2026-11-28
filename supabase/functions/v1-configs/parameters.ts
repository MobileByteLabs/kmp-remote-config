import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type { Audience } from "../_shared/condition.ts";

/**
 * Resolve this caller's parameter values.
 *
 * A thin call into `resolve_parameters`, deliberately. The matching rules — platform, screen,
 * semver window — already exist in SQL for conditions, and re-implementing them here would
 * give the product two definitions of what "Android beta" means. They would agree in review
 * and drift in production, and the first symptom would be a user seeing the wrong value.
 *
 * Returns {} rather than throwing when anything goes wrong. A parameter lookup failing must
 * not take down the configs response beside it: a dark banner is a worse outcome than a
 * parameter falling back to its in-app default, which is exactly what the SDK does with an
 * absent key.
 */
export async function resolveParameters(
  db: SupabaseClient,
  appId: string,
  environment: string,
  audience: Audience,
): Promise<Record<string, unknown>> {
  // `at` and `bucket_seed` are stripped: the clock and the percentile seed are the database's to
  // decide, never something a request can supply.
  const { at: _at, bucket_seed: _seed, ...safe } = audience;
  const { data, error } = await db.rpc("resolve_parameters", { p_app: appId, p_audience: safe, p_env: environment });
  if (error || data == null) return {};
  return data as Record<string, unknown>;
}
