import { fromFirebase } from "./firebase-import.js";
/**
 * The only client this module needs: an HTTPS caller holding an access token and nothing else.
 *
 * No Supabase key of any kind — not service-role, not even anon. `v1-admin` authenticates the
 * bearer token and forwards it to `api.rconfig_api`, which decides everything. That is what
 * finally removes the laptop-holds-a-service-key problem rather than relocating it.
 */
export function createApiClient(functionsUrl, token) {
    return {
        async call(op, args) {
            let res;
            try {
                res = await fetch(`${functionsUrl.replace(/\/$/, "")}/v1-admin`, {
                    method: "POST",
                    headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
                    body: JSON.stringify({ op, args }),
                });
            }
            catch (e) {
                // A network failure is NOT a refusal. Saying "not permitted" here would send someone to
                // regenerate a token that was fine.
                return { error: `could not reach the control plane: ${e.message}` };
            }
            let body;
            try {
                body = await res.json();
            }
            catch {
                return { error: `the control plane returned ${res.status} with no JSON body` };
            }
            return body;
        },
    };
}
/**
 * The single call this module makes.
 *
 * A transport failure is reported as such rather than as a refusal: "could not reach the
 * control plane" sends someone to check the network, where "not permitted" sends them to
 * regenerate a token that was fine.
 */
async function call(db, _token, op, args = {}) {
    // The token is held by the client, not threaded per call — it is a property of the connection,
    // the same way a session is. The parameter stays in each signature so the call sites read as
    // authenticated operations rather than anonymous ones.
    const envelope = await db.call(op, args);
    if (envelope.error)
        return { error: envelope.error };
    return envelope.data;
}
export const listApps = (db, token) => call(db, token, "list_apps");
const env = (e) => (e ? { target_environment: e } : {});
export const listParameters = (db, token, appId, e) => call(db, token, "list_parameters", { app_id: appId, ...env(e) });
export const listConditions = (db, token, appId, e) => call(db, token, "list_conditions", { app_id: appId, ...env(e) });
export const listVersions = (db, token, appId, e) => call(db, token, "list_versions", { app_id: appId, ...env(e) });
export const previewForDevice = (db, token, appId, audience, e) => call(db, token, "preview_for_device", { app_id: appId, audience, ...env(e) });
export const explainParameter = (db, token, parameterId, audience) => call(db, token, "explain_parameter", { parameter_id: parameterId, audience });
export const onboardApp = (db, token, input) => call(db, token, "onboard_app", { ...input });
/**
 * Add a platform key to an app that already exists.
 *
 * `onboardApp` mints keys only while CREATING an app and refuses a slug it has seen before, so
 * an app registered for Android and later shipped on iOS had no path to an iOS key — and could
 * not reuse the Android one, because `app_key.platform` is enforced rather than advisory
 * (`_shared/identity.ts` answers a mismatch with 403 `platform_mismatch`).
 *
 * Same envelope as onboarding, so a caller that already renders onboarding's keys renders these.
 */
export const issueKey = (db, token, input) => call(db, token, "issue_key", { ...input });
export const listKeys = (db, token, appId) => call(db, token, "list_keys", { app_id: appId });
/**
 * Retire one key. Idempotent — re-revoking reports `already_revoked` rather than failing, so a
 * cleanup that re-runs does not trip on the rows it already handled.
 *
 * Revoking the last active key of an environment is refused unless `force`, because it 403s
 * every client in that environment on its next fetch.
 */
export const revokeKey = (db, token, keyId, force = false) => call(db, token, "revoke_key", { key_id: keyId, ...(force ? { force: true } : {}) });
export const listConfigs = (db, token, appId) => call(db, token, "list_configs", { app_id: appId });
/**
 * Instantiate a template for an app.
 *
 * Omit `payload` to adopt the template's `default_payload` — real copy that could ship as
 * written, rather than the empty form every config used to start from. The default is COPIED
 * into the config, so editing the template later never rewrites live content under an app.
 *
 * The created config is always DISABLED. There is deliberately no flag to override that: a
 * config created live is a message shown to real users by a call meant only to author one.
 */
export const createConfig = (db, token, appId, c) => call(db, token, "create_config", { app_id: appId, ...c });
/**
 * Edit one config. An absent key leaves its field alone, so updating copy cannot silently clear
 * targeting the caller never mentioned; an explicit `[]` still clears an array back to "all".
 */
export const updateConfig = (db, token, configId, c) => call(db, token, "update_config", { config_id: configId, ...c });
export const createParameter = (db, token, appId, p, e) => call(db, token, "create_parameter", { app_id: appId, ...p, ...env(e) });
export const createCondition = (db, token, appId, c, e) => call(db, token, "create_condition", { app_id: appId, ...c, ...env(e) });
/**
 * Note there is no `app_id` here: this names a PARAMETER, and the funnel resolves the owning
 * app to scope-check it. That absence was a hole until migration 017 — the generic scope check
 * keys on `app_id`, so the one write that changes what a targeted audience receives was
 * skipping it entirely.
 */
export const addOverride = (db, token, o) => call(db, token, "add_override", { ...o });
export const publish = (db, token, appId, e, description) => call(db, token, "publish", { app_id: appId, ...env(e), ...(description ? { description } : {}) });
export const rollback = (db, token, appId, version, e) => call(db, token, "rollback", { app_id: appId, version, ...env(e) });
// ── 037: edit, delete, templates, snapshot. Every write is a DRAFT; publish is separate. ──────
export const updateParameter = (db, token, parameterId, p) => call(db, token, "update_parameter", { parameter_id: parameterId, ...p });
export const deleteParameter = (db, token, parameterId) => call(db, token, "delete_parameter", { parameter_id: parameterId });
export const updateCondition = (db, token, conditionId, c) => call(db, token, "update_condition", { condition_id: conditionId, ...c });
/** Refused while an override uses the condition, unless `cascade` (which deletes those overrides). */
export const deleteCondition = (db, token, conditionId, cascade = false) => call(db, token, "delete_condition", { condition_id: conditionId, cascade });
export const updateOverride = (db, token, o) => call(db, token, "update_override", { ...o });
export const deleteOverride = (db, token, o) => call(db, token, "delete_override", { ...o });
export const exportTemplate = (db, token, appId, e) => call(db, token, "export_template", { app_id: appId, ...env(e) });
/** `merge` keeps what the template does not mention; `replace` deletes it. `dry_run` writes nothing. */
export const importTemplate = (db, token, appId, template, o = {}) => call(db, token, "import_template", {
    app_id: appId, template, mode: o.mode ?? "merge", dry_run: o.dry_run ?? false, ...env(o.env),
});
/** What devices on this environment receive right now; null when it has never published. */
export const getPublishedSnapshot = (db, token, appId, e) => call(db, token, "get_published_snapshot", { app_id: appId, ...env(e) });
/** Convert a Firebase Remote Config template and import it as drafts, returning what was skipped. */
export async function importFirebaseTemplate(db, token, appId, firebase, o = {}) {
    const { template, report } = fromFirebase(firebase);
    const counts = await importTemplate(db, token, appId, template, o);
    if ("error" in counts)
        return counts;
    return { counts: counts, report };
}
export const recordEvents = (db, token, appId, deviceId, events, e, dims) => call(db, token, "record_events", { app_id: appId, device_id: deviceId, events, ...env(e), ...(dims ? { dims } : {}) });
