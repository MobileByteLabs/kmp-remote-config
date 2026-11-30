import { realtimeBlock } from "./realtime.ts";
import { applyExperiments, type SnapshotExperiment } from "./experiment.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { isIdentityError, resolveIdentity } from "../_shared/identity.ts";
import { checkAttestation } from "../_shared/attestation-gate.ts";
import { corsPreflight, failSoftConfigs, jsonForbidden, jsonOk, jsonRateLimited } from "../_shared/respond.ts";
import { consumeRateLimit, readSubject } from "../_shared/rate-limit.ts";
import {
  type ConfigRow,
  deviceOnly,
  matchesAudience,
  parameterGroups,
  parseTargeting,
  sdkCanRender,
  type TemplateRow,
  toWireConfig,
  usesDeviceSpecificTargeting,
} from "./audience.ts";
import { resolveParameters } from "./parameters.ts";
import { inRollout } from "./rollout.ts";

// A snapshot entry is `to_jsonb(config) || {template:…}`, so it carries every config column
// plus the template contract frozen at publish time. Schedule bounds travel with it because
// they are evaluated at FETCH time, not publish time — see below.
type Row = ConfigRow & {
  template: TemplateRow;
  starts_at?: string | null;
  ends_at?: string | null;
  rollout_percentage?: number;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return corsPreflight();
  // Even a wrong method fails soft: a client bug must not surface as an error screen.
  if (req.method !== "GET") return failSoftConfigs();

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    // A missing binding is an operator mistake, not something the app should break over.
    if (!url || !svc) return failSoft("env_binding_missing");

    const db = createClient(url, svc, { auth: { persistSession: false } });

    const id = await resolveIdentity(db, req.headers);
    if (isIdentityError(id)) return jsonForbidden(id.code);

    // VERIFIES, not merely detects. This route previously accepted any non-empty
    // X-RC-Attestation, so a key set to `required` had a control that reported working and
    // did not: a garbage string returned 200 with the full payload. Same class as the
    // write-path hole, in the sibling route.
    const gate = await checkAttestation(
      id.attestationPolicy,
      req.headers.get("X-RC-Attestation"),
      id.appId,
      id.keyId,
      Deno.env.get("RC_ASSERTION_SECRET"),
    );
    if (gate) return jsonForbidden(gate);

    // O2: 60 req/min/key for reads, read from app_key.rate_limit_per_min so one noisy
    // integration can be tuned without a deploy.
    //
    // Placed AFTER identity because the subject is the resolved key id — there is no
    // per-key bucket for a request whose key is invalid. Those already cost only the key
    // lookup and 403 before reaching here. A caller hammering with a GARBAGE key is
    // therefore not limited by this; that needs an IP-keyed limit, which O2 does not
    // specify and this does not pretend to provide.
    //
    // A cache HIT never reaches this code, which is the intent: the limiter only charges
    // requests that were going to query the database anyway.
    const rate = await consumeRateLimit(db, readSubject(id.keyId, req.headers.get("X-RC-Device")), id.rateLimitPerMin);
    if (!rate.allowed) return jsonRateLimited(rate);

    const h = req.headers;
    const ctx = {
      platform: h.get("X-RC-Platform"),
      appVersion: h.get("X-RC-App-Version"),
      sdkVersion: h.get("X-RC-SDK-Version"),
      screen: new URL(req.url).searchParams.get("screen"),
      // Bucketing input. Absent for an SDK older than the rollout feature, or a host app that
      // blocked it — such a caller is EXCLUDED from any partial rollout rather than included,
      // because the alternative turns "10%" into "10% plus everyone we cannot identify".
      deviceId: h.get("X-RC-Device"),
    };
    // Build, OS version, country, locale, first-open, custom signals (027). Parsed once and used
    // only for parameter conditions; config targeting keeps its own columns.
    const targeting = parseTargeting(h);

    // A missing SDK version fails every template's min_sdk_version check, so ONE absent
    // header silently blacks out the whole product — indistinguishable from "no configs",
    // which is the exact defect §2.1 describes. Integration misconfiguration must be loud,
    // same class as a bad package id.
    if (!ctx.sdkVersion?.trim()) return jsonForbidden("sdk_version_missing");

    const now = Date.now();
    // Serve the latest PUBLISHED snapshot, never the live `config` rows. Reading the drafts is
    // what made every edit live on the next fetch: an operator mid-sentence in the dashboard
    // was already shipping. `config` is now the draft surface and this is the gate.
    //
    // Scoped by the app resolved from the key. service_role bypasses RLS, so this scoping
    // IS the tenant boundary — there is no policy behind it to catch a mistake here.
    const { data, error } = await db
      .from("config_version")
      .select("content, parameters, experiments")
      .eq("app_id", id.appId)
      // The key's environment (034): a dev key never sees prod's versions, or the reverse.
      .eq("environment", id.targetEnvironment)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) return failSoft("config_query_failed");

    // An app that has never published serves nothing. Fail CLOSED on purpose: the alternative
    // — falling back to the drafts — would reinstate the exact gap this phase closes, and
    // would do it silently on precisely the apps nobody has reviewed yet.
    const snapshot = ((data?.content ?? []) as unknown as Row[]);
    // Server-only parameters (048) are published for backends and never reach a device: not their
    // values (resolve_parameters drops them), not their group names, not their effect on caching.
    const deviceParameters = deviceOnly(data?.parameters);

    // A client may bound the request to the templates the screen it is rendering actually
    // hosts. Empty or absent means everything, which is what an unscoped host asks for and what
    // every client before this sent.
    //
    // Narrowing only. This cannot widen what a caller receives — every other filter below still
    // runs — so the worst a malformed value can do is return less, never more.
    const wanted = new Set(
      (new URL(req.url).searchParams.get("templates") ?? "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    );

    const configs = snapshot
      .filter((r) => r.template != null)
      .filter((r) => wanted.size === 0 || wanted.has(r.template_id))
      // Schedule is evaluated HERE rather than frozen into the snapshot, so a config published
      // today with a start of next Tuesday begins serving on Tuesday with no second publish.
      // Everything else about the row is fixed at publish; only the clock moves.
      .filter((r) => withinSchedule(r, now))
      .filter((r) => matchesAudience(r, ctx))
      .filter((r) => inRollout(r.id, ctx.deviceId, r.rollout_percentage ?? 100))
      .filter((r) => sdkCanRender(r.template, ctx.sdkVersion))
      .map((r) => toWireConfig(r, r.template));

    // Parameters resolve against the SAME audience tuple the configs just filtered on, so a
    // response is internally consistent: a caller cannot receive a config targeted at Android
    // beta alongside a parameter value resolved for someone else.
    // Settings ride in the same envelope the transport already fetches, so honouring them
    // costs the client no extra request. Read alongside the parameters rather than before:
    // neither gates the other, and serialising two awaits would add a round trip to every
    // config fetch for no benefit.
    const settingsQuery = db.from("app_settings")
      .select("enabled, fetch_interval_seconds, cache_ttl_seconds, max_retries, backoff_base_seconds, realtime_enabled")
      .eq("app_id", id.appId)
      .eq("environment", id.targetEnvironment)
      .maybeSingle();
    const topicQuery = db.from("app").select("realtime_topic").eq("id", id.appId).maybeSingle();

    const audience = {
      platform: ctx.platform,
      screen: ctx.screen,
      app_version: ctx.appVersion,
      ...targeting,
    };
    const resolved = await resolveParameters(db, id.appId, id.targetEnvironment, audience);

    // Experiments (038) run from the same published snapshot. Bandit weights are machine-written
    // runtime state (experiment_allocation, updated by the tick) — like the schedule clock, not an
    // operator edit, so reading them live does not bypass the publish gate.
    const experiments = (data?.experiments ?? []) as SnapshotExperiment[];
    const allocations: Record<string, Record<string, number>> = {};
    const banditVariants = experiments.filter((e) => e.mode === "bandit").flatMap((e) => e.variants.map((v) => v.id));
    if (banditVariants.length) {
      const { data: rows } = await db.from("experiment_allocation").select("variant_id, weight").in("variant_id", banditVariants);
      for (const e of experiments) {
        for (const v of e.variants) {
          const row = rows?.find((x) => x.variant_id === v.id);
          if (row) (allocations[e.id] ??= {})[v.id] = row.weight;
        }
      }
    }
    const { parameters, experimentKeys } = applyExperiments(resolved, experiments, audience, allocations, now);

    // An app with no settings row falls back to the SDK's own defaults rather than to
    // "disabled". A missing row must never read as a kill switch — that would black out an
    // app nobody had touched.
    const { data: settingsRow } = await settingsQuery;
    // realtime_enabled steers the `realtime` block below; it is not an SDK setting.
    const { realtime_enabled, ...sdkSettings } = settingsRow ?? {};
    const settings = settingsRow ? sdkSettings : undefined;
    const { data: appRow } = await topicQuery;
    const realtime = realtimeBlock(
      settingsRow ? { enabled: settingsRow.enabled, realtime_enabled } : undefined,
      appRow?.realtime_topic,
      id.targetEnvironment,
      { url: Deno.env.get("SUPABASE_URL"), apikey: Deno.env.get("SUPABASE_ANON_KEY") },
    );

    // CACHING DEPENDS ON WHETHER A ROLLOUT IS IN FLIGHT.
    //
    // Without a partial rollout no device identity participates in the response, so it is
    // shared across every device in the same audience tuple — which is what keeps it
    // effectively free at the edge.
    //
    // The moment any config is partially rolled out, the response becomes device-SPECIFIC.
    // Serving it from a shared cache would hand one device's rollout membership to every
    // other device behind that cache entry, which both breaks the staging and makes the
    // bucketing look random from the outside. So caching is dropped for exactly those
    // responses, and kept for the common case where nothing is staged.
    // A parameter condition on percentile, custom signals or first-open time is device-specific in
    // the same way, and those inputs are not in `Vary`, so it drops caching too.
    const deviceSpecific = snapshot.some((r) => (r.rollout_percentage ?? 100) < 100) ||
      usesDeviceSpecificTargeting(deviceParameters) || experiments.length > 0;

    return jsonOk(
      {
        schema_version: 1,
        configs,
        parameters,
        parameter_groups: parameterGroups(deviceParameters),
        // Which keys came from which experiment variant — the SDK reports one exposure per
        // activation for exactly these. Absent when the device is in no experiment.
        ...(experimentKeys.length ? { experiment_keys: experimentKeys } : {}),
        ...(settings ? { settings } : {}),
        ...(realtime ? { realtime } : {}),
        // Where the database lives. The SDK sends it back as `x-region` so later requests run next
        // to the database rather than next to the caller: ~0.7 s vs ~1.45 s measured from India.
        ...(Deno.env.get("RC_FUNCTION_REGION") ? { function_region: Deno.env.get("RC_FUNCTION_REGION") } : {}),
      },
      deviceSpecific ? 0 : 60,
    );
  } catch (e) {
    return failSoft("unhandled", e);
  }
});

/** A null bound means "unbounded in that direction", which is the common case. */
function withinSchedule(r: Row, nowMs: number): boolean {
  if (r.starts_at && Date.parse(r.starts_at) > nowMs) return false;
  if (r.ends_at && Date.parse(r.ends_at) < nowMs) return false;
  return true;
}

/**
 * Fail soft, but never silently. §8.1 requires the failure be reported, "because a fetch
 * failure and an empty set are otherwise indistinguishable — the exact gap §2.1 describes".
 * Without this emit the server reproduces the very defect the product exists to remove.
 *
 * Operation SHAPE only: a stage code and an error class. Never config ids, payloads, or
 * device_id.
 */
function failSoft(stage: string, e?: unknown): Response {
  console.error(JSON.stringify({
    route: "v1-configs",
    stage,
    error: e instanceof Error ? e.name : undefined,
  }));
  return failSoftConfigs();
}
