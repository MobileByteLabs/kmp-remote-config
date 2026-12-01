# One prompt to integrate

> Give an AI agent a token and one sentence.

Add the MCP server to your agent, then ask:

> Integrate rconfig into this project. Token: rcp_…

The agent will: detect the project type (KMP, Android, iOS, desktop or web) → create the product and issue a key (or use
the `rck_` key you gave it) → register the package → add the dependency, init code and defaults → add one sample
parameter read → build → call `verify_integration`, which fetches live and reports the values.

| Agent | Set up |
|---|---|
| Claude Code | `claude mcp add rconfig -e RCONFIG_ACCESS_TOKEN=rcp_… -- npx -y @mobilebytelabs/rconfig-mcp` |
| Codex | `codex mcp add rconfig --env RCONFIG_ACCESS_TOKEN=rcp_… -- npx -y @mobilebytelabs/rconfig-mcp` |
| Cursor / Windsurf / other | `{"mcpServers":{"rconfig":{"command":"npx","args":["-y","@mobilebytelabs/rconfig-mcp"],"env":{"RCONFIG_ACCESS_TOKEN":"rcp_…"}}}}` |

No agent? `RCONFIG_TOKEN=rcp_… npx @mobilebytelabs/rconfig-cli init` does the same from the terminal
(or `rconfig init --key rck_…` when the product already exists).

## Playbook for agents

Everything below is written for the agent doing the work. Follow it in order; each step names the
tool and where every value comes from, so nothing has to be asked for that can be read.

### 1. Onboard the app

An app must be **registered** before a device is served: its package or bundle id per platform, and
for Android at least one signing-certificate fingerprint. An unregistered app gets
`403 app_not_registered`; an Android build signed with an unlisted certificate gets `403 cert_mismatch`.
Issuing a key registers the app, so onboarding is one call — but only if you pass the right values.

Read them from the project. Do not ask the user for anything in this table.

| Value | Where to read it |
|---|---|
| `bundle_id` | Android: `applicationId` in the app module's `build.gradle(.kts)` (or the version catalog it points at). iOS: `PRODUCT_BUNDLE_IDENTIFIER` in the `.xcconfig` or `project.pbxproj`. KMP: one id for every target. `detect_project` reports it. |
| `platforms` | The targets the project actually builds: `android`, `ios`, `desktop`, `web` (`wasm` counts as web). `detect_project` reports the type. |
| `display_name` | The app's display name (`app_name` string, `CFBundleDisplayName`, or the project name). |
| Debug fingerprint | `integrate_project` reads it from `~/.android/debug.keystore` by itself. By hand: `./gradlew signingReport`, the `SHA-256` line of the `debug` variant. |
| Upload-key fingerprint | `./gradlew signingReport`, the `release` variant — when the release keystore is on this machine. |
| Play app-signing fingerprint | **Not on this machine.** Play re-signs the release build. It is in Play Console → Test and release → App integrity → App signing. Ask the user for this one, or tell them to add it on the dashboard's Platforms page. |

Then either:

- `integrate_project { path, cert_digests?: [...] }` — detects the project, creates the product,
  registers it, issues the key and wires the SDK. With no `cert_digests` it registers this machine's
  debug certificate, which covers local builds only. Run with `dry_run: true` first and show the patch.
- or `onboard_app { display_name, bundle_id, platforms, cert_digests }` when the SDK is already wired.

Always finish by telling the user which fingerprints are registered and which are still missing. A
store build will be refused until the Play app-signing fingerprint is registered.

### 2. Check it

`verify_integration { key, package_name, platform, cert_sha256 }` makes the request the app will make
and reports what comes back, or the refusal and what to fix:

| Refusal | Meaning | Fix |
|---|---|---|
| `app_not_registered` | this package is not registered for this platform | register it (Platforms page), or onboard with the right `bundle_id` / `platforms` |
| `cert_mismatch` | the build's certificate is not registered | add its SHA-256 fingerprint |
| `package_mismatch` | the key belongs to another package | use the key issued for this app |
| `key_invalid` | revoked or mistyped key | `list_keys` |

### 3. Add configs

A **config** is one instance of a template: a dialog, sheet, banner, fullscreen takeover, or an ad in a
slot. Parameters (typed values the app reads) are separate: `create_parameter`.

1. Pick the template and surface.

   | `template_id` | `display` | Required payload fields |
   |---|---|---|
   | `announcement` | dialog · bottom_sheet · banner | `title`, `body` (+ `cta_label`, `cta_action`, `image_url`) |
   | `information` | banner | `title`, `body` |
   | `notification` | dialog · bottom_sheet | `title`, `body`, `cta_label`, `cta_action` |
   | `update_available` | dialog · fullscreen | `store_url`, `forced` (+ `release_notes`) |
   | `rating_prompt` | dialog | `title`, `body`, `store_url` |
   | `paywall_upsell` | fullscreen · bottom_sheet | `headline`, `cta_label`, `cta_action` (+ `benefits[]`, `price_text`) |
   | `promo_offer` | bottom_sheet · fullscreen | `headline`, `cta_label`, `cta_action` (+ `offer_code`, `expires_at`) |
   | `whats_new` | bottom_sheet · fullscreen | `version`, `items[]` |
   | `policy_update` | fullscreen · dialog | `title`, `summary`, `policy_url`, `effective_at` |
   | `maintenance` | fullscreen · banner | `title`, `body`, `window_start`, `window_end` |
   | `incident_outage` | banner · dialog | `title`, `body` |
   | `survey_nps` | bottom_sheet | `question` |
   | `native_ad` | inline | `format`, `headline` — see [Native ads](native-ads.md) |

   `cta_action` is one string: `dismiss`, `premium`, `https://…`, `store:https://…`,
   `deeplink:app://…`, or a type the app registered itself.

2. `create_config { app_id, template_id, display, payload, priority, max_impressions, cooldown_hours }`.
   - It is created **disabled**. Nothing is live yet.
   - `priority`: the higher number wins when several configs are eligible.
   - `max_impressions`: per device, `0` = unlimited. `cooldown_hours`: gap between showings.
   - A native ad targets a slot: `display: "inline"` and `screens: ["<the placement name in the app>"]`.
     Read the placement name from the app's `RConfigNativeAd(placement = "…")` call.
3. `update_config { config_id, is_enabled: true }` once the copy is right.
4. `preview_for_device` if you want to see what a given audience would receive.
5. **`publish { app_id }`.** Nothing reaches a device until this. Say so to the user before you do it.

Things an agent gets wrong:

- **Editing is not shipping.** `create_config` and `update_config` change drafts. Publish is the step
  that reaches users, and it is the one to confirm first.
- **A dismissed config stays dismissed** until its content changes. Editing the payload, template or
  surface gives it a new version and shows it again; changing targeting, schedule or caps does not.
- **Version windows, schedules and "dismissible"** are set on the dashboard's config editor; the tools
  above do not expose them yet. Tell the user when one of those is needed rather than leaving it unset.
