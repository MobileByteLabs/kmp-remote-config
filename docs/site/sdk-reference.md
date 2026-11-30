# SDK reference

> The API on each platform. One core underneath, so behaviour is identical everywhere.

## Kotlin (KMP, Android, desktop)

### Lifecycle

| API | What it does |
|---|---|
| `RemoteConfig.initialize(options, httpClient): RemoteConfig` | Creates the app's one instance; later calls return it. See [Initialise once](dependency-injection.md) |
| `RemoteConfig.instance` / `RemoteConfig.core` | The instance (and its wiring, for template hosts) — throws until initialised |
| `RemoteConfig.isInitialized` | Whether `initialize` (or Koin) has run |
| `Module.remoteConfig(options)` | Koin: binds `RemoteConfig`, `RConfigCore` and the template ViewModel, created at `startKoin` |
| `RConfigOptions(publishableKey, packageName, appVersion = "")` | `defaults`, `signals`, `platform`, `baseUrl`, `buildNumber`, `locale`, `region`, `certDigest`. Blank version → read from the app (Android, iOS) |

### Fetching (suspend)

| API | What it does |
|---|---|
| `suspend fun fetchAndActivate(): Boolean` | Fetch, then apply; true when the active values changed |
| `suspend fun fetch(minimumIntervalSeconds: Long? = null): FetchStatus` | Fetch only — values stay pending until `activate()`. Honours the server's interval (`THROTTLED`) |
| `fun activate(): Boolean` | Apply the last fetch |
| `fun RemoteConfig.start(scope): Job` | `fetchAndActivate()` then `applyUpdates()` in `scope` — the usual start |
| `suspend fun RemoteConfig.applyUpdates()` | Activate every realtime update as it arrives; suspends until cancelled |
| `lastFetchStatus`, `lastFetchTimeMs`, `settings` | Diagnostics |

### Reading

| API | What it does |
|---|---|
| `getString / getBoolean / getLong / getDouble / getJson(key)` | The active value, or null when neither remote nor default has it |
| `getValue(key): RemoteConfigValue` | `.asString()…`, plus `.source`: `STATIC` · `DEFAULT` · `REMOTE` |
| `getAll(group = null)` | Every active value, optionally one group |
| `stringFlow / booleanFlow / longFlow / doubleFlow(key): Flow<T>` | The current value, then each change an activation makes (distinct) |
| `valueFlow(key): Flow<RemoteConfigValue>` | Same, with the source |
| `activations: StateFlow<Int>` | Ticks on every activation that changed something |
| `updates: Flow<ConfigUpdate>` | Realtime publishes: changed keys, **fetched but not active**. Collecting opens the socket |
| `addOnConfigUpdateListener(listener)` | The callback form of `updates`; returns a registration to `remove()` |

### Compose (`cmp-remote-config-compose`)

| API | What it does |
|---|---|
| `remoteConfig.collectStringAsState(key)` (+ `Boolean`, `Long`, `Double`) | `State<T>` that recomposes on activation |
| `RConfigTemplateHost(core = RemoteConfig.core)` | Server-driven dialogs, sheets, banners, full-screen templates |
| `RemoteConfigHost()` | The same, through Koin's `RemoteConfigViewModel` (with the `remoteConfig { }` builder DSL) |
| `RConfigNativeAd(placement, modifier, core, onAction)` | A [native ad](native-ads.md) slot: the `native_ad` targeted at `placement`, or nothing |
| `RConfigNativeAdContent(item)` | Draws one native ad as authored — for previews and galleries |

### Views and Swing hosts

| API | What it does |
|---|---|
| `RConfigViews.templateHost(context)` | An Android `View` for templates; add it over your root layout |
| `RConfigSwing.templatePanel()` | A Swing `JComponent` for templates |
| `RConfigViews.nativeAd(context, placement)` | A native ad slot as an Android `View` |

### Analytics and targeting

| API | What it does |
|---|---|
| `logEvent(name, params)` | A custom event, used by experiment goals |
| `suspend fun flushEvents()` | Send queued events now (e.g. when backgrounded) |
| `RConfigCore.signals.set(map)` | Custom signals conditions can target |

## Java

`RConfig.initialize(options)` → the same single instance, wrapped in a callback API: `fetchAndActivate(listener)`,
`fetch(listener)`, `activate()`, `getString/getBoolean/getLong/getDouble(key)`, `getSource(key)`, `getKeys()`,
`addOnConfigUpdateListener(keys -> …)` (returns a handle to `remove()`), `logEvent`, `flushEvents`,
`setCustomSignals`. Callbacks run on the main thread (Android) or the AWT event thread (desktop).

## Swift

```swift
RConfig.configure(publishableKey: "rck_live_…", defaults: ["welcome_message": "Hello"])  // bundle id + version read from the app
let changed = try await RConfig.shared.fetchAndActivate()
let text = RConfig.shared.string("welcome_message")          // bool · int · double · source(_:)

.task {                                                       // live updates while the view is on screen
    for await _ in RConfig.shared.updates { RConfig.shared.activate() }
}
RConfigTemplateView()                                         // over your root view
```

## TypeScript / JavaScript

```ts
import { RConfig, renderTemplates } from "@mobilebytelabs/rconfig"

const rc = new RConfig("rck_live_…", "my-site", "1.4.0", { defaults: { welcome_message: "Hello" } })
await rc.fetchAndActivate()
rc.getString("welcome_message")                // getBoolean · getNumber · getSource
const stop = rc.onConfigUpdate(() => rc.activate())
await renderTemplates(document.body, rc)
```
