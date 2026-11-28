import { createClient } from "jsr:@supabase/supabase-js@2";
import { thompsonWeights } from "../_shared/stats.ts";

/**
 * Bandit tick (rconfig-firebase-parity / 05). Called hourly by pg_cron (migration 039) with the
 * shared secret from Vault. For every RUNNING experiment in `bandit` mode it computes each variant's
 * probability of being best (Thompson sampling, 5% floor per variant) from its exposures and
 * conversions, and writes the weights to experiment_allocation, which v1-configs reads at serve
 * time. Machine-written runtime state — never an operator edit, so it does not bypass publish.
 */
Deno.serve(async (req) => {
  const secret = Deno.env.get("RC_TICK_SECRET");
  if (!secret || req.headers.get("x-rc-tick-secret") !== secret) {
    return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
  }
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const { data: exps, error } = await db.from("experiment").select("id").eq("status", "running").eq("mode", "bandit");
  if (error) return new Response(JSON.stringify({ error: error.code }), { status: 500 });

  const updated: { experiment: string; weights: number[] }[] = [];
  for (const e of exps ?? []) {
    const { data: rows, error: rErr } = await db.rpc("experiment_results", { p_experiment: e.id });
    if (rErr || !Array.isArray(rows) || rows.length < 2) continue;
    const weights = thompsonWeights(rows.map((r: { converted: number; exposed: number }) => ({
      conversions: Number(r.converted), exposures: Number(r.exposed),
    })));
    const { error: wErr } = await db.from("experiment_allocation").upsert(
      rows.map((r: { variant_id: string }, i: number) => ({ variant_id: r.variant_id, weight: weights[i], computed_at: new Date().toISOString() })),
    );
    if (!wErr) updated.push({ experiment: e.id, weights });
  }
  return new Response(JSON.stringify({ updated }), { headers: { "content-type": "application/json" } });
});
