#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createApiClient } from "./operations.js";
import { DEFAULT_BASE_URL, integrateProject, readProject, verifyIntegration } from "./integrate-io.js";
import { detectProject } from "./integrate.js";
import { addOverride, createCondition, createParameter, explainParameter, listApps, createConfig, issueKey, listConditions, listConfigs, listKeys, listParameters, listVersions, revokeKey, onboardApp, previewForDevice, updateConfig, publish, rollback, updateParameter, deleteParameter, updateCondition, deleteCondition, updateOverride, deleteOverride, exportTemplate, importTemplate, importFirebaseTemplate, getPublishedSnapshot, } from "./operations.js";
/**
 * MCP server for the rconfig control plane.
 *
 * ## What this is, and is not
 *
 * A stdio tool whose ONLY credential is an rcp_ access token (see the startup check below). Every
 * call goes to `v1-admin`, which hands the token to `rconfig_api`; that one funnel authenticates,
 * checks the permission and the app scope on every call, so revoking a token takes effect at once.
 *
 * ## Why the tools are shaped this way
 *
 * `publish` is a SEPARATE tool from every write. An agent that edited and published in one
 * step would make the Phase 02 safety gate decorative — the whole point is that a change is
 * staged, reviewable, and deliberate. An agent can stage ten edits and a human can still look
 * before any device sees them.
 */
const FUNCTIONS_URL = process.env.RCONFIG_FUNCTIONS_URL ?? DEFAULT_BASE_URL;
const ACCESS_TOKEN = process.env.RCONFIG_ACCESS_TOKEN ?? process.env.RCONFIG_TOKEN ?? "";
const PUBLISHABLE_KEY = process.env.RCONFIG_KEY ?? "";
// Two modes. An rcp_ access token unlocks every management tool. A publishable key alone (rck_ —
// public, it ships in apps) gets ONLY the integration tools: detect, integrate with that key, and
// verify. No admin tool is even registered then, so least privilege is structural, not a check.
const FULL = /^rcp_[A-Za-z0-9]{40}$/.test(ACCESS_TOKEN);
if (!FULL && !PUBLISHABLE_KEY) {
    console.error("rconfig-mcp: set RCONFIG_ACCESS_TOKEN (rcp_… from Account → Access Tokens) for every tool,\n" +
        "  or RCONFIG_KEY (an rck_ publishable key) for the integration tools only.\n" +
        "  This server holds no Supabase key; the token is checked by the control plane on every call.");
    process.exit(2);
}
const db = createApiClient(FUNCTIONS_URL, FULL ? ACCESS_TOKEN : "");
// The token's SHAPE is checked at startup — local, free, and it catches the common mistake
// (pasting a public rck_ publishable key where the secret rcp_ access token belongs) at the
// moment the operator is looking at the terminal.
if (ACCESS_TOKEN && !/^rcp_[A-Za-z0-9]{40}$/.test(ACCESS_TOKEN)) {
    console.error(/^rck_/.test(ACCESS_TOKEN)
        ? "rconfig-mcp: RCONFIG_ACCESS_TOKEN looks like a publishable key (rck_…). That key is PUBLIC " +
            "and belongs in your app's source code; it cannot authenticate the control plane. " +
            "Generate an access token (rcp_…) under Account → Access Tokens."
        : "rconfig-mcp: RCONFIG_ACCESS_TOKEN is not a valid access token. Expected an rcp_ token " +
            "from Account → Access Tokens.");
    process.exit(2);
}
// There is deliberately NO identity resolution or memoisation here any more.
//
// `api.rconfig_api` verifies the token on EVERY call, so revocation takes effect on the very
// next request rather than at the next restart — which is the gap the in-process design had.
// Caching identity here would quietly reintroduce it.
const server = new McpServer({ name: "rconfig", version: "0.1.0" });
/** Tools return data as JSON text — the model reads it; nothing here renders for a human. */
const reply = (payload) => ({
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
});
/** Which drafts a tool reads or writes: dev, staging or prod (the default). */
const targetEnvironment = z.enum(["dev", "staging", "prod"]).optional()
    .describe("which environment's drafts: dev | staging | prod (default prod). A key serves one environment.");
const audienceShape = {
    platform: z.string().describe("android | ios | desktop | web | wasm"),
    app_version: z.string().describe("semver, e.g. 4.3.0"),
    screen: z.string().nullable().optional().describe("screen scope, or null for untargeted"),
};
// ── integration (both modes) ─────────────────────────────────────────────────
server.tool("detect_project", "Look at a project directory and report what it is — KMP, Android-only, iOS-only, desktop (JVM) or web — " +
    "with the package / bundle id and the module that will receive the SDK. Run this first.", { path: z.string().describe("absolute path of the project root") }, async ({ path }) => reply(detectProject(readProject(path)) ?? { error: "no Gradle, Xcode/SPM or package.json project found" }));
server.tool("integrate_project", "Wire rconfig into a project: adds the dependency, a setup file with the key and defaults, and a sample " +
    "`welcome_message` read. With an access token and no key it also creates the product, its key and the " +
    "published sample parameter. Idempotent. Run with dry_run first and show the patch to the user.", {
    path: z.string().describe("absolute path of the project root"),
    key: z.string().optional().describe("an existing rck_ publishable key; omit to create the product (needs an access token)"),
    package_name: z.string().optional().describe("override the detected package / bundle id"),
    name: z.string().optional().describe("product display name when creating one"),
    cert_digests: z.array(z.string()).optional()
        .describe("Android signing fingerprints (SHA-256) to register when creating the product: debug, upload AND Play app-signing. Omit and this machine's debug certificate is registered, which covers local builds only."),
    dry_run: z.boolean().optional(),
}, async ({ path, key, package_name, name, cert_digests, dry_run }) => {
    try {
        const r = await integrateProject({
            dir: path, key: key ?? (FULL ? undefined : PUBLISHABLE_KEY), packageName: package_name, name, dryRun: dry_run,
            certDigests: cert_digests,
            token: FULL ? ACCESS_TOKEN : undefined, db: FULL ? db : undefined,
        });
        return reply({ type: r.plan.detection.type, app_id: r.appId, key: r.key, written: r.written, next_steps: r.plan.nextSteps, patch: r.summary });
    }
    catch (e) {
        return reply({ error: e.message });
    }
});
server.tool("verify_integration", "Make the request the integrated app will make (GET /v1-configs) and report what it gets back: the " +
    "parameters and configs, or the refusal (e.g. app_not_registered, cert_mismatch) with what to fix.", {
    key: z.string().describe("the rck_ publishable key the app uses"),
    package_name: z.string(),
    platform: z.enum(["android", "ios", "desktop", "web"]),
    cert_sha256: z.string().optional().describe("Android signing fingerprint, when the product pins one"),
}, async ({ key, package_name, platform, cert_sha256 }) => reply(await verifyIntegration({ key, packageName: package_name, platform, cert: cert_sha256, baseUrl: FUNCTIONS_URL })));
server.resource("docs-index", "https://rconfig.mobilebytesensei.com/llms.txt", { mimeType: "text/plain" }, async (uri) => ({
    contents: [{ uri: uri.href, text: await (await fetch(uri.href)).text() }],
}));
server.resource("docs-full", "https://rconfig.mobilebytesensei.com/llms-full.txt", { mimeType: "text/plain" }, async (uri) => ({
    contents: [{ uri: uri.href, text: await (await fetch(uri.href)).text() }],
}));
if (!FULL) {
    await server.connect(new StdioServerTransport());
}
else {
    // ── discovery ────────────────────────────────────────────────────────────────
    server.tool("list_apps", "List every app in this control plane, with its slug, platforms and id. Start here: every " +
        "other tool takes an app_id, and this is the only way to discover one.", {}, 
    // The funnel already filters to the token's scope — a model told an app exists would
    // immediately try to use it and be refused, so the filtering happens at the source.
    async () => reply(await listApps(db, ACCESS_TOKEN)));
    server.tool("list_parameters", "List an app's typed parameters, with how many conditional overrides each carries.", { app_id: z.string().uuid(), target_environment: targetEnvironment }, async ({ app_id, target_environment }) => reply(await listParameters(db, ACCESS_TOKEN, app_id, target_environment)));
    server.tool("list_conditions", "List an app's named audience conditions and how many parameters reference each.", { app_id: z.string().uuid(), target_environment: targetEnvironment }, async ({ app_id, target_environment }) => reply(await listConditions(db, ACCESS_TOKEN, app_id, target_environment)));
    server.tool("list_versions", "List an app's published revisions, newest first. Every revision is immutable.", { app_id: z.string().uuid(), target_environment: targetEnvironment }, async ({ app_id, target_environment }) => reply(await listVersions(db, ACCESS_TOKEN, app_id, target_environment)));
    // ── onboarding ───────────────────────────────────────────────────────────────
    server.tool("onboard_app", "Register an app end to end: the app, a live and test publishable key per platform, and the " +
        "package and certificate bindings those keys are checked against. Kotlin Multiplatform " +
        "shares ONE application id across every target, which is what bundle_id means here.", {
        display_name: z.string().describe("human name, e.g. 'rconfig Sample'"),
        bundle_id: z.string().describe("reverse-DNS application id shared by every target, e.g. com.mobilebytesensei.rconfig"),
        platforms: z.array(z.string()).describe("android | ios | desktop | web | wasm"),
        cert_digests: z.array(z.string()).optional()
            .describe("SHA-256 signing fingerprints. Android only. Plural: Play re-signs, so the upload key and the app-signing key are different certificates."),
        // There is deliberately NO owner_id parameter. Ownership comes from the access token and
        // nowhere else. The previous version accepted one and fell back to an env var, which once
        // identity is token-derived becomes privilege escalation: any caller could mint an app
        // owned by another user and have it appear in that user's dashboard.
    }, 
    // The scoped-token refusal and ownership both live in the funnel now (migration 017):
    // a scoped token cannot register a new app, and the owner is the token's user.
    async (input) => reply(await onboardApp(db, ACCESS_TOKEN, input)));
    server.tool("issue_key", "Issue a publishable key for an app that ALREADY EXISTS. Omitting `platform` mints a key " +
        "that serves every target of the app, which is what a Kotlin Multiplatform consumer wants: " +
        "one key, set up once in Koin. onboard_app cannot help here — it mints keys only while " +
        "creating an app and refuses a name it has already seen.", {
        app_id: z.string().uuid(),
        platform: z.string().optional()
            .describe("OMIT for a key that serves every platform — the normal case for a Kotlin Multiplatform app. Pin one only for a genuine exception, e.g. a white-label build under its own bundle id."),
        environment: z.enum(["live", "test"]).optional()
            .describe("omit to mint both, which is what onboard_app does per platform"),
        bundle_id: z.string().optional()
            .describe("defaults to the bundle id already on this app's keys; pass one only if this platform ships under a different identifier"),
        cert_digests: z.array(z.string()).optional()
            .describe("SHA-256 signing fingerprints. Android only."),
        rotate: z.boolean().optional()
            .describe("issue a second key alongside an active one. Without this a repeat call is refused and names the existing key, because running the same command twice is likelier than an intended rotation."),
    }, async (input) => reply(await issueKey(db, ACCESS_TOKEN, input)));
    // ── configs ──────────────────────────────────────────────────────────────────
    server.tool("list_configs", "List an app's configs — the template instances that become dialogs, sheets, banners and " +
        "fullscreen takeovers in the SDK. Includes each one's payload, surface and whether it is live.", { app_id: z.string().uuid() }, async ({ app_id }) => reply(await listConfigs(db, ACCESS_TOKEN, app_id)));
    server.tool("create_config", "Instantiate a template for an app. Omit `payload` to adopt the template's default — real " +
        "copy that could ship as written, not an empty form. The default is COPIED, so editing the " +
        "template later never rewrites live content. The config is always created DISABLED; enable " +
        "it with update_config once its copy is right.", {
        app_id: z.string().uuid(),
        template_id: z.string().describe("e.g. announcement, update_available, rating_prompt, native_ad (an ad in an app-placed slot: display inline, screens = placement names)"),
        display: z.string().optional().describe("defaults to the template's first allowed surface"),
        payload: z.record(z.string(), z.unknown()).optional()
            .describe("must satisfy the template's payload_schema; the server rejects one that cannot render"),
        screens: z.array(z.string()).optional().describe("empty = every screen"),
        platforms: z.array(z.string()).optional().describe("empty = every platform"),
        priority: z.number().optional(),
        is_dismissible: z.boolean().optional()
            .describe("defaults to false for templates that require acknowledgement, true otherwise"),
        max_impressions: z.number().int().min(0).optional()
            .describe("per device; 0 = unlimited. Defaults to 1 for overlays, unlimited for a native ad"),
        cooldown_hours: z.number().int().min(0).optional()
            .describe("hours between showings. Defaults to 24 for overlays, 0 for a native ad"),
    }, async ({ app_id, ...c }) => reply(await createConfig(db, ACCESS_TOKEN, app_id, c)));
    server.tool("list_keys", "List an app's publishable keys, including revoked ones. Keys are public — they ship inside " +
        "every client binary — so the key itself is returned; this is how you find an id to revoke.", { app_id: z.string().uuid() }, async ({ app_id }) => reply(await listKeys(db, ACCESS_TOKEN, app_id)));
    server.tool("revoke_key", "Retire a publishable key. Idempotent. Refuses to revoke the last active key of an " +
        "environment — that 403s every client in it on the next fetch — unless force is passed; " +
        "issue the replacement first instead.", {
        key_id: z.string().uuid(),
        force: z.boolean().optional()
            .describe("allow revoking the last active key of its environment"),
    }, async ({ key_id, force }) => reply(await revokeKey(db, ACCESS_TOKEN, key_id, force ?? false)));
    server.tool("update_config", "Edit one config — its copy, its surface, its targeting, or whether it is live. An absent " +
        "field is left alone, so changing copy cannot clear targeting you did not mention; pass an " +
        "explicit [] to clear screens or platforms back to 'everywhere'.", {
        config_id: z.string().uuid(),
        payload: z.record(z.string(), z.unknown()).optional(),
        display: z.string().optional(),
        is_enabled: z.boolean().optional().describe("true makes it live to real users"),
        priority: z.number().optional(),
        screens: z.array(z.string()).optional(),
        platforms: z.array(z.string()).optional(),
    }, async ({ config_id, ...c }) => reply(await updateConfig(db, ACCESS_TOKEN, config_id, c)));
    // ── authoring ────────────────────────────────────────────────────────────────
    server.tool("create_parameter", "Create a typed parameter with a default. The default must match the declared type — a " +
        "boolean parameter cannot hold the string \"yes\".", {
        app_id: z.string().uuid(),
        key: z.string().describe("lower_snake_case, e.g. welcome_banner_enabled"),
        type: z.enum(["string", "boolean", "number", "json"]),
        default_value: z.any().describe("served when no condition matches"),
        description: z.string().optional(),
        group: z.string().optional().describe("parameter group, e.g. 'checkout' — getAll(group) reads them together"),
        server_only: z.boolean().optional()
            .describe("backend-only: published for the server SDK (@mobilebytelabs/rconfig-server), never sent to apps"),
        target_environment: targetEnvironment,
    }, async ({ app_id, target_environment, ...rest }) => reply(await createParameter(db, ACCESS_TOKEN, app_id, rest, target_environment)));
    server.tool("create_condition", "Create a named audience condition. Define it once and attach it to many parameters — a " +
        "parameter stores a REFERENCE, so editing the condition changes every parameter using it.", {
        app_id: z.string().uuid(),
        name: z.string().describe("how you will recognise it, e.g. 'Android beta users'"),
        predicate: z.record(z.string(), z.any())
            .describe('e.g. {"platforms":["android"],"min_app_version":"4.0.0"}; absent keys mean no constraint'),
        priority: z.number().int().optional().describe("default ordering when attaching; defaults to 100"),
        target_environment: targetEnvironment,
    }, async ({ app_id, target_environment, ...rest }) => reply(await createCondition(db, ACCESS_TOKEN, app_id, rest, target_environment)));
    server.tool("add_override", "Attach a condition to a parameter with the value it should serve. Overrides are checked in " +
        "priority order, lowest first, and the FIRST match wins — so a device receives exactly one " +
        "value. Two overrides cannot share a priority.", {
        parameter_id: z.string().uuid(),
        condition_id: z.string().uuid(),
        value: z.any(),
        priority: z.number().int().describe("lower is checked first"),
    }, async (input) => reply(await addOverride(db, ACCESS_TOKEN, input)));
    // ── inspection ───────────────────────────────────────────────────────────────
    server.tool("preview_for_device", "What a device with this audience would receive right now, read from the PUBLISHED snapshot. " +
        "Unpublished edits do not appear here, which is the point.", { app_id: z.string().uuid(), target_environment: targetEnvironment, ...audienceShape }, async ({ app_id, target_environment, ...audience }) => reply(await previewForDevice(db, ACCESS_TOKEN, app_id, audience, target_environment)));
    server.tool("explain_parameter", "Which rule decides one parameter for a given audience, and whether it was a condition or " +
        "the default. Use this to answer 'why is this device getting that value?'.", { parameter_id: z.string().uuid(), ...audienceShape }, async ({ parameter_id, ...audience }) => reply(await explainParameter(db, ACCESS_TOKEN, parameter_id, audience)));
    // ── release ──────────────────────────────────────────────────────────────────
    server.tool("publish", "Publish the current drafts as a new immutable version. NOTHING an agent changes reaches a " +
        "device until this is called — that separation is deliberate, so a human can review staged " +
        "edits before they ship.", { app_id: z.string().uuid(), target_environment: targetEnvironment,
        description: z.string().optional().describe("what this release changes, shown in the history") }, async ({ app_id, target_environment, description }) => reply(await publish(db, ACCESS_TOKEN, app_id, target_environment, description)));
    server.tool("rollback", "Roll back to an earlier version. Forward-only: this publishes a NEW version carrying the old " +
        "content, and the version being undone stays in the history.", { app_id: z.string().uuid(), version: z.number().int().positive(), target_environment: targetEnvironment }, async ({ app_id, version, target_environment }) => reply(await rollback(db, ACCESS_TOKEN, app_id, version, target_environment)));
    // ── editing (037): every change is a DRAFT until publish ─────────────────────
    server.tool("update_parameter", "Change a parameter's type, default, description, group or server_only. Only the fields given change.", {
        parameter_id: z.string().uuid(),
        type: z.enum(["string", "boolean", "number", "json"]).optional(),
        default_value: z.any().optional(),
        description: z.string().nullable().optional(),
        group: z.string().nullable().optional(),
        server_only: z.boolean().optional()
            .describe("backend-only: published for the server SDK (@mobilebytelabs/rconfig-server), never sent to apps"),
    }, async ({ parameter_id, ...rest }) => reply(await updateParameter(db, ACCESS_TOKEN, parameter_id, rest)));
    server.tool("delete_parameter", "Delete a parameter and its overrides. Devices keep the published value until the next publish.", { parameter_id: z.string().uuid() }, async ({ parameter_id }) => reply(await deleteParameter(db, ACCESS_TOKEN, parameter_id)));
    server.tool("update_condition", "Change a condition's name, predicate or priority. Every parameter using it follows.", {
        condition_id: z.string().uuid(),
        name: z.string().optional(),
        predicate: z.record(z.string(), z.any()).optional(),
        priority: z.number().int().optional(),
    }, async ({ condition_id, ...rest }) => reply(await updateCondition(db, ACCESS_TOKEN, condition_id, rest)));
    server.tool("delete_condition", "Delete a condition. Refused while a parameter override uses it, unless cascade is true (which " +
        "deletes those overrides too).", { condition_id: z.string().uuid(), cascade: z.boolean().optional() }, async ({ condition_id, cascade }) => reply(await deleteCondition(db, ACCESS_TOKEN, condition_id, cascade ?? false)));
    server.tool("update_override", "Change the value or priority of a condition's override on a parameter.", {
        parameter_id: z.string().uuid(), condition_id: z.string().uuid(),
        value: z.any().optional(), priority: z.number().int().optional(),
    }, async (input) => reply(await updateOverride(db, ACCESS_TOKEN, input)));
    server.tool("delete_override", "Remove a condition's override from a parameter.", { parameter_id: z.string().uuid(), condition_id: z.string().uuid() }, async (input) => reply(await deleteOverride(db, ACCESS_TOKEN, input)));
    // ── templates ────────────────────────────────────────────────────────────────
    const importOptions = {
        mode: z.enum(["merge", "replace"]).optional()
            .describe("merge (default) keeps parameters and conditions the template does not mention; replace deletes them"),
        dry_run: z.boolean().optional().describe("report what would be created, updated and deleted, and write nothing"),
        target_environment: targetEnvironment,
    };
    server.tool("export_template", "Export an environment's parameters and conditions as a portable rconfig-template/1 document — for " +
        "backup, review, or copying to another app or environment.", { app_id: z.string().uuid(), target_environment: targetEnvironment }, async ({ app_id, target_environment }) => reply(await exportTemplate(db, ACCESS_TOKEN, app_id, target_environment)));
    server.tool("import_template", "Import an rconfig-template/1 document as DRAFTS. Run with dry_run first to see the counts.", { app_id: z.string().uuid(), template: z.record(z.string(), z.any()), ...importOptions }, async ({ app_id, template, mode, dry_run, target_environment }) => reply(await importTemplate(db, ACCESS_TOKEN, app_id, template, { mode, dry_run, env: target_environment })));
    server.tool("import_firebase_template", "Migrate from Firebase Remote Config: convert a Firebase template (the REST `remoteConfig` JSON " +
        "or a console export) and import it as drafts. Returns a report of every condition and value " +
        "that could not be expressed — show it to the user before publishing.", { app_id: z.string().uuid(), firebase_template: z.record(z.string(), z.any()), ...importOptions }, async ({ app_id, firebase_template, mode, dry_run, target_environment }) => reply(await importFirebaseTemplate(db, ACCESS_TOKEN, app_id, firebase_template, { mode, dry_run, env: target_environment })));
    server.tool("get_published_snapshot", "The exact published version on an environment (null if never published): parameters — server-only " +
        "ones included, which devices never receive — configs, running experiments and live bandit weights. " +
        "This is what the server SDK evaluates.", { app_id: z.string().uuid(), target_environment: targetEnvironment }, async ({ app_id, target_environment }) => reply(await getPublishedSnapshot(db, ACCESS_TOKEN, app_id, target_environment)));
    await server.connect(new StdioServerTransport());
}
