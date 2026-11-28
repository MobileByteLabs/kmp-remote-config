<!--
⚠️ REDIRECT NOTICE — This file is kept for backwards compatibility.
Current docs have moved to docs/remote-config/
  → README:  docs/remote-config/README.md
  → Setup:   docs/remote-config/SETUP.md
  → AI sync: docs/remote-config/CLAUDE_AI_SETUP.md

Current artifacts: io.github.mobilebytelabs:cmp-remote-config          (headless, 15 KMP targets)
                   io.github.mobilebytelabs:cmp-remote-config-compose  (UI + remoteConfig { } DSL)
                   — both at the shared kmpremoteconfig.version. The
                   `cmp-remote-config` coordinate below was never published.
Current package:  com.mobilebytelabs.remoteconfig
Current table:    product_remote_config (not remote_config)
-->

> **Docs moved** → [`docs/remote-config/README.md`](remote-config/README.md) | [`SETUP.md`](remote-config/SETUP.md)
> Split into `cmp-remote-config` (headless) + `cmp-remote-config-compose` (UI) — use the new docs.

---

# Remote Config Module (Legacy — see docs/remote-config/)

> `io.github.mobilebytelabs:cmp-remote-config:1.0.0` ← stale, current is `io.github.mobilebytelabs:cmp-remote-config:2.1.0`

A Firebase Remote Config-like messaging system powered by Supabase. Remotely push dialogs, banners, full-screen overlays, and bottom sheets to users with frequency control, scheduling, targeting, and action buttons.

## Display Types

```
┌─ DIALOG ──────────────┐  ┌─ FULLSCREEN ──────────┐  ┌─ BANNER ──────────────┐
│                       │  │                   [X] │  │ 🚀 New update! [→]    │
│   🚀 Update Ready!   │  │                       │  └───────────────────────┘
│                       │  │     🎉 Big News!      │
│   New version 3.0     │  │                       │  ┌─ BOTTOM_SHEET ────────┐
│   is available with   │  │   We've completely    │  │                       │
│   exciting features!  │  │   redesigned the app  │  │   Rate Us ⭐           │
│                       │  │   for you...          │  │                       │
│  [Update Now]         │  │                       │  │   Enjoying the app?   │
│  [Maybe Later]        │  │  [Get Started]        │  │   [Rate Now] [Later]  │
│                       │  │  [Skip]               │  │                       │
└───────────────────────┘  └───────────────────────┘  └───────────────────────┘
```

## Features

- **4 display types** — Dialog, Full Screen, Banner, Bottom Sheet
- **Frequency control** — `max_impressions` (show N times, 0 = unlimited) + `cooldown_hours` (min hours between shows)
- **Scheduling** — `start_at` / `end_at` for time-limited campaigns
- **Action buttons** — Primary + secondary with URL, deeplink, store, or dismiss actions
- **Priority system** — Higher priority configs shown first
- **Dismissible control** — Force-show for critical updates (`is_dismissible: false`)
- **Local tracking** — Impression counters + timestamps survive app restarts (Settings)
- **Multi-app** — Same table, filtered by `product_type`
- **Platform targeting** — Filter by `platform` (all, android, ios, desktop)
- **Version targeting** — `min_app_version` / `max_app_version` for version-specific messages

## Use Cases

| Use Case | display_type | max_impressions | cooldown | action_type |
|----------|:----------:|:---------------:|:--------:|:-----------:|
| Force update | fullscreen | 0 (unlimited) | 0 | store |
| Rate us | dialog | 3 | 72h | store |
| New feature | bottom_sheet | 1 | 0 | deeplink |
| Maintenance | banner | 0 | 1h | dismiss |
| Promo / sale | fullscreen | 5 | 24h | url |
| Survey | dialog | 1 | 0 | url |

## Setup

### 1. Add dependency

```kotlin
// gradle/libs.versions.toml
[versions]
kmpremoteconfig = "1.0.0"

[libraries]
cmp-remote-config = { module = "io.github.mobilebytelabs:cmp-remote-config", version.ref = "kmpremoteconfig" }
```

```kotlin
// build.gradle.kts
commonMain.dependencies {
    implementation(libs.cmp.remote.config)
}
```

### 2. Create Supabase table

Run in your shared Supabase project's SQL Editor:

```sql
CREATE TABLE product_remote_config (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    product_type TEXT NOT NULL,
    platform TEXT DEFAULT 'all',
    min_app_version TEXT,
    max_app_version TEXT,
    title TEXT NOT NULL,
    description TEXT,
    image_url TEXT,
    display_type TEXT NOT NULL DEFAULT 'dialog',
    priority INT DEFAULT 0,
    is_dismissible BOOLEAN DEFAULT true,
    action_text TEXT,
    action_type TEXT DEFAULT 'none',
    action_value TEXT,
    secondary_action_text TEXT,
    secondary_action_type TEXT DEFAULT 'dismiss',
    secondary_action_value TEXT,
    max_impressions INT DEFAULT 1,
    cooldown_hours INT DEFAULT 24,
    start_at TIMESTAMPTZ DEFAULT NOW(),
    end_at TIMESTAMPTZ,
    is_enabled BOOLEAN DEFAULT true,
    accent_color TEXT,
    icon_emoji TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_remote_config_product ON product_remote_config(product_type, is_enabled);

ALTER TABLE product_remote_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read configs" ON product_remote_config FOR SELECT USING (true);
```

### 3. Initialize

Uses the same `FeatureRequestConfig` from the feature-request module:

```kotlin
FeatureRequestConfig.init(
    supabaseUrl = "https://your-project.supabase.co",
    supabaseAnonKey = "your-anon-key",
    productType = "your_app_name",
)
```

### 4. Install Koin module

```kotlin
import com.mobilebytesensei.remoteconfig.di.remoteConfigModule

modules(remoteConfigModule)
```

### 5. Add to any screen

```kotlin
import com.mobilebytesensei.remoteconfig.ui.RemoteConfigHost
import com.mobilebytesensei.remoteconfig.model.ActionType

@Composable
fun HomeScreen() {
    // Your content...

    RemoteConfigHost(
        onAction = { actionType, actionValue ->
            when (actionType) {
                ActionType.URL -> openUrl(actionValue)
                ActionType.STORE -> openPlayStore()
                ActionType.DEEPLINK -> navigate(actionValue)
                else -> {}
            }
        },
    )
}
```

## A/B experiments

Split an audience between values of one or more parameters and measure a goal event.

1. **Create** (dashboard → Experiments → New experiment, or the API): name, goal event (a
   `logEvent` name, e.g. `purchase`), parameter, control and treatment values, split, the share of
   traffic that enters, an optional audience condition, and the mode.
2. **Start.** This validates the setup (two or more variants, exactly one control, weights adding up
   to 100 %, every value fitting its parameter's type) and **publishes**. The running experiment is
   part of the new version, so it passes the same gate as any other change.
3. **Read the results** on the experiment page. Each variant shows exposed devices, conversions,
   P(beats control) and a 95 % lift interval, all Bayesian (a Beta posterior per variant), plus a
   daily chart.
4. **Roll out the winner.** Its values become the parameter defaults (or an override under the
   experiment's condition), and that publishes too. **Stop** publishes everyone back to the normal
   values.

```kotlin
// Nothing experiment-specific in the app: read the parameter and log the goal.
Button(onClick = { rc.logEvent("purchase") }) { Text(rc.getString("cta_copy") ?: "Buy now") }
```

**How assignment works.** It is deterministic per experiment and device, computed at the edge
from the published snapshot. Enrollment and variant use independent hashes, so raising traffic
from 10 % to 20 % only adds devices, and an enrolled device keeps its variant. A device with no
device id is never enrolled. A running experiment is frozen: to change it, stop it and start a new
one, so results never mix two designs.

**Exposure and conversion.** Reading a parameter an experiment set reports one `param_exposure`
per activation, and the server keeps the device's first exposure. A goal event counts only for a
device that was already exposed.

**Bandit mode.** Every hour, traffic shifts toward the variant most likely to be best (Thompson
sampling, never below 5 % per variant). Use it when you want to earn while you learn, rather than
measure an exact effect.

## Admin API, CLI and migration

Everything the dashboard does is also an API, for scripts, CI and AI agents. All of it goes through
one entry point, `POST /functions/v1/v1-admin` with `{ "op", "args" }`, authenticated by an
**rcp_ access token** (dashboard → Account → Access Tokens). Each token carries its permissions
(`read`, `write`, `publish`) and, optionally, the apps it may touch. Every write is a **draft**:
nothing reaches a device until `publish`. Ops that read or write drafts take `target_environment`
(`dev` | `staging` | `prod`, default `prod`).

| Op | Needs | Args |
|---|---|---|
| `list_apps` · `list_parameters` · `list_conditions` · `list_versions` · `list_configs` · `list_keys` | read | `app_id` |
| `preview_for_device` · `explain_parameter` | read | `app_id` / `parameter_id`, `audience` |
| `export_template` · `get_published_snapshot` | read | `app_id` |
| `create_parameter` · `update_parameter` · `delete_parameter` | write | `app_id` / `parameter_id`, fields |
| `create_condition` · `update_condition` · `delete_condition` | write | `app_id` / `condition_id`, fields; delete takes `cascade` |
| `add_override` · `update_override` · `delete_override` | write | `parameter_id`, `condition_id`, `value`, `priority` |
| `import_template` | write | `app_id`, `template`, `mode` (`merge` \| `replace`), `dry_run` |
| `onboard_app` · `issue_key` · `revoke_key` · `create_config` · `update_config` | write | see the MCP tool descriptions |
| `publish` · `rollback` | publish | `app_id`, `description` / `version` |

**Templates.** `export_template` returns an environment's drafts as `rconfig-template/1`:
`{schema, parameters:[{key,type,description,group,default,values:[{condition,value,priority}]}],
conditions:[{name,predicate,priority}], configs:[…]}`. `import_template` writes it back, so
`export → import` copies an app, or an environment, exactly. Configs are exported for reference and
not imported yet.

### CLI

```bash
npm pack ./cli && npm i -g ./mobilebytelabs-rconfig-cli-*.tgz   # not on the npm registry yet
rconfig login                                                     # hidden prompt → ~/.config/rconfig/credentials (0600)
rconfig apps list
rconfig params set new_checkout true --type boolean --app my-app --env dev
rconfig conditions set pro_users --predicate '{"signals":[{"key":"tier","op":"eq","value":"pro"}]}' --app my-app
rconfig overrides set new_checkout pro_users true --app my-app
rconfig publish --app my-app --env dev --message "new checkout for pro users"
rconfig export --app my-app -o template.json && rconfig import template.json --mode replace --app my-other-app --dry-run
```

`--app` takes an id or a slug, and `--json` prints machine-readable output. Exit codes: 0 ok, 1 refused
by the server, 2 usage error. `RCONFIG_TOKEN` overrides the stored token.

### Migrating from Firebase Remote Config

```bash
firebase remoteconfig:get -o firebase.json        # or download the template from the console
rconfig import firebase.json --firebase --dry-run --app my-app
rconfig import firebase.json --firebase --app my-app && rconfig publish --app my-app
```

The same conversion is the MCP tool `import_firebase_template`. What maps:

| Firebase | rconfig |
|---|---|
| `device.os == 'ios'` / `in [...]` | `platforms` |
| `app.version.>=(…)` / `<=` | `min_app_version` / `max_app_version` |
| `app.build.>=(…)` / `<=` | `min_build` / `max_build` |
| `device.country in [...]` · `device.language in [...]` | `countries` · `languages` |
| `percent <= n` · `percent between 0 and n` | `percentile` (devices are re-bucketed) |
| `app.customSignal['k'] <op> v` | `signals` |
| `app.firstOpenTimestamp` · `dateTime` | `first_open_after/before` · `starts_at/ends_at` |
| `&&` · condition order | one condition · priority (first wins) |
| `valueType` · `parameterGroups` | `type` · `group` |

**Not imported, and reported with a reason:** `||`, `app.userProperty`, `app.audiences`,
`app.firebaseInstallationId`, `device.prefers`, `app.id`, `percent between a and b` with `a > 0`,
non-UTC `dateTime`, and a parameter whose default is `useInAppDefault`. That last one is skipped
because rconfig serves a key only with a server default, and inventing one would override the app's
bundled value. Values that pointed at a skipped condition are dropped, so those users get the
default. The dry run lists every one of these.

### Server SDK (Node, Deno, Bun)

`@mobilebytelabs/rconfig-server` evaluates parameters inside your backend from the published
snapshot. It makes one API call at start and one per refresh; every `evaluate()` is local and
synchronous, using the same resolver the device path is tested against. See `server-sdk/README.md`.

## Real-time updates

A publish reaches listening devices in seconds instead of at their next fetch interval.

```kotlin
val registration = rc.addOnConfigUpdateListener(object : ConfigUpdateListener {
    override fun onUpdate(update: ConfigUpdate) {
        // update.updatedKeys were FETCHED, not applied — activate when the app is ready.
        if ("checkout_copy" in update.updatedKeys) rc.activate()
    }
    override fun onError(status: FetchStatus) { /* the refetch failed; active values unchanged */ }
})
// later
registration.remove()
```

**How it works.** Each publish or rollback broadcasts one message, `{version, changed_keys}`, on a
Supabase Realtime channel private to the app and environment. It never carries a value. The SDK
then refetches through `/v1-configs`, so keys, attestation, targeting and rate limits all still
apply, and reports the parameter keys whose fetched value differs from the active one. Like
Firebase, it does **not** activate them for you. A burst of publishes costs one refetch per
in-flight request, never one per publish.

**Measured** on a physical Android device (prod, from India, 10 runs): p50 2.4 s, max 5.0 s from
publish to the listener. About 0.8 s of that is the broadcast; the rest is the refetch. Requests
run next to the database (`function_region` / `x-region`), which halved the refetch from far
regions.

**Free-tier ceiling and fallback.** Supabase Free allows 200 concurrent Realtime connections and
2 M messages a month; one publish is one message whatever the fleet size. Realtime is
best-effort: a refused or dropped socket reconnects with jittered backoff (1–60 s), and the app's
normal fetch interval still applies, so an install never goes without updates.

**Kill switch.** With `enabled = false` (or `realtime_enabled = false`) nothing is broadcast and
the SDK closes its socket at its next fetch. A disabled install still checks in once per fetch
interval, so turning the SDK back on reaches it.

## Analytics

The SDK reports how configs and parameters are used, so the dashboard can show adoption without a
second analytics product. Events are batched, persisted, and sent to `POST /v1-events`.

| Event | Sent when | Fields |
|---|---|---|
| `fetch` | every `fetch()` that is not blocked by the kill switch | `status`: `success` · `failure` · `throttled` |
| `activate` | `activate()` changed the active values | — |
| `custom` | the app calls `logEvent(name, params)` | `name`, up to 10 primitive `params` |
| `kill_switch` | the server turned the SDK off; sent once, then nothing | — |
| `impression` · `dismiss` · `ack` · `action` | a delivered config is shown / interacted with | `config_id` |
| `param_exposure` | reserved for experiments (A/B) | `param_key`, `experiment_id`, `variant_id` |

```kotlin
rc.logEvent("checkout_started", mapOf("cart_items" to 3, "vip" to true))

// When the app leaves the foreground (Activity.onStop, scenePhase .background, visibilitychange):
rc.flushEvents()
```

`logEvent` names and param keys are snake_case (`^[a-z][a-z0-9_]{0,63}$`); values are String, Number
or Boolean. An invalid event is dropped on the device.

**Delivery.** Events queue on the device (persisted, at most 500; the oldest are dropped first) and
are sent in batches of up to 100 when 20 are waiting or 30 seconds have passed, and on
`flushEvents()`. A failed send backs off (`backoff_base_seconds × 2^n`). Every event carries a unique
id, and the server ignores an id it has already stored, so retries never double-count.

**What is collected.** The pseudonymous per-install device id the SDK already uses for rollouts,
plus platform, app version, OS version and country, which come from the request headers, not from
the event. No names, emails or advertising ids. No device id → nothing is collected. Kill switch
off → nothing is sent.

**Retention.** Raw events are kept for 90 days. Daily rollups (per platform, app version and
country, plus daily active devices) are kept indefinitely and are what the dashboard reads. They
are refreshed every hour.

**In the dashboard.** `/dashboard` compares every product over 7, 30 or 90 days: average DAU,
fetches, impressions, CTR and dismiss rate, each with its change against the previous period and a
daily trend, plus the platform mix and a badge when the kill switch is on. Each product has an
**Analytics** page (`/apps/<id>/analytics`) with charts, platform / app-version / country filters
kept in the URL so a view can be shared, the top versions and countries, and kill-switch hits. A
banner appears once the database passes 350 MB of the 500 MB free tier. Fetch interval, cache TTL,
retries, real-time and the kill switch are edited per environment on **SDK settings**
(`/apps/<id>/settings`). They reach devices on the next fetch and need no publish.

Opening `/` takes you to the last product you opened. With no product remembered, you go to your
only product, or to a picker if you have several.

## How It Works

```
App opens → RemoteConfigHost fetches active configs from Supabase
    ↓
Evaluator checks each config (sorted by priority):
├─ is_enabled?
├─ impressions < max_impressions?
├─ hours since last shown >= cooldown_hours?
├─ not permanently dismissed?
└─ If ALL pass → Show config → increment local counter
    ↓
Display based on display_type:
├─ dialog → Material Dialog
├─ fullscreen → Full screen overlay
├─ banner → Top banner bar
└─ bottom_sheet → Modal bottom sheet
```

## Insert Configs via Supabase

Use the SQL Editor or REST API to insert configs:

```sql
INSERT INTO product_remote_config (product_type, title, description, display_type, icon_emoji,
    action_text, action_type, secondary_action_text, secondary_action_type,
    max_impressions, cooldown_hours, priority, is_enabled)
VALUES (
    'reels_downloader',
    'Rate Us',
    'Enjoying the app? Leave us a review!',
    'dialog',
    '⭐',
    'Rate Now', 'store',
    'Maybe Later', 'dismiss',
    3, 72, 10, true
);
```

## Table Fields Reference

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| product_type | TEXT | required | App identifier |
| platform | TEXT | 'all' | Target platform filter |
| title | TEXT | required | Message title |
| description | TEXT | null | Message body |
| display_type | TEXT | 'dialog' | dialog, fullscreen, banner, bottom_sheet |
| priority | INT | 0 | Higher = shown first |
| is_dismissible | BOOL | true | Can user close it? |
| action_text | TEXT | null | Primary button label |
| action_type | TEXT | 'none' | none, url, deeplink, store, dismiss |
| action_value | TEXT | null | URL / deeplink path |
| secondary_action_text | TEXT | null | Secondary button label |
| secondary_action_type | TEXT | 'dismiss' | Same as action_type |
| max_impressions | INT | 1 | Show N times (0 = unlimited) |
| cooldown_hours | INT | 24 | Min hours between shows |
| start_at | TIMESTAMP | NOW() | When to start showing |
| end_at | TIMESTAMP | null | When to stop (null = forever) |
| is_enabled | BOOL | true | Master on/off |
| icon_emoji | TEXT | null | Emoji icon (⭐, 🚀, ⚠️) |
| accent_color | TEXT | null | Hex color (#6366F1) |

## Architecture

```
com.mobilebytesensei.remoteconfig/
├── RemoteConfigEvaluator.kt        # Decides which config to show
├── model/
│   └── RemoteConfig.kt             # Data class + DisplayType + ActionType enums
├── network/
│   └── RemoteConfigService.kt      # Supabase fetch
├── local/
│   └── RemoteConfigLocalStore.kt   # Impression counters (Settings)
├── ui/
│   ├── RemoteConfigHost.kt         # Drop-in composable
│   ├── RemoteConfigViewModel.kt    # State management
│   ├── RemoteConfigDialog.kt       # Dialog display
│   ├── RemoteConfigFullScreen.kt   # Full screen display
│   ├── RemoteConfigBanner.kt       # Banner display
│   └── RemoteConfigBottomSheet.kt  # Bottom sheet display
└── di/
    └── RemoteConfigModule.kt       # Koin DI
```
