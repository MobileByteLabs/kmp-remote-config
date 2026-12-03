# Kotlin Multiplatform

> One integration in `commonMain` for Android, iOS, desktop and web — Flow, suspend and Compose state.

?> **Fastest path:** `rconfig init` (or the [one-prompt agent flow](agents.md)) detects Koin and Compose and writes
this setup for you.

## 1. Add the dependency

```kotlin
// shared/build.gradle.kts
kotlin {
    sourceSets {
        commonMain.dependencies {
            implementation("io.github.mobilebytelabs:cmp-remote-config-compose:5.0.4")
        }
        // one Ktor engine per target — the SDK ships none, so it reuses yours
        androidMain.dependencies { implementation("io.ktor:ktor-client-okhttp:3.2.1") }
        appleMain.dependencies { implementation("io.ktor:ktor-client-darwin:3.2.1") }
        jvmMain.dependencies { implementation("io.ktor:ktor-client-cio:3.2.1") }
        wasmJsMain.dependencies { implementation("io.ktor:ktor-client-js:3.2.1") }
    }
}
```

Headless (no Compose)? Use `cmp-remote-config` instead.

## 2. Options and keys, in `commonMain`

```kotlin
object RConfigKeys {
    const val WELCOME_MESSAGE = "welcome_message"
    const val MAX_ITEMS = "max_items"
}

val rconfigOptions = RConfigOptions(
    publishableKey = "rck_live_…",       // Dashboard → Keys. Public by design.
    packageName = "com.example.app",    // one id for every target, registered under Platforms
    appVersion = "4.3.0",               // optional on Android/iOS (read from the app); needed for desktop/web
).apply {
    defaults = mapOf(RConfigKeys.WELCOME_MESSAGE to "Hello", RConfigKeys.MAX_ITEMS to 20)
}
```

## 3. Initialise once

<!-- tabs:start -->

#### **Koin**

```kotlin
val rconfigModule = module {
    remoteConfig(rconfigOptions)      // binds RemoteConfig; uses the HttpClient in your graph if there is one
}

fun initKoin() = startKoin { modules(rconfigModule, appModule) }
```

#### **Manual**

```kotlin
// Once per platform entry point (Application.onCreate, MainViewController, main()):
RemoteConfig.initialize(rconfigOptions, HttpClient())   // HttpClient() picks the target's engine
```

<!-- tabs:end -->

Both give the same single instance — see [Initialise once, use anywhere](dependency-injection.md).

## 4. Keep it fresh, show templates

Once, at the root of your Compose UI:

```kotlin
@Composable
fun App() {
    val remoteConfig = RemoteConfig.instance            // or koinInject()
    LaunchedEffect(remoteConfig) { remoteConfig.start(this) }   // fetch, then live updates while composed
    AppNavHost()
    RConfigTemplateHost()                               // server-driven dialogs, sheets, banners
}
```

## 5. Read values

<!-- tabs:start -->

#### **ViewModel (Flow)**

```kotlin
class HomeViewModel(remoteConfig: RemoteConfig) : ViewModel() {
    val welcome: StateFlow<String> = remoteConfig.stringFlow(RConfigKeys.WELCOME_MESSAGE)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), "")
}
// Koin: viewModelOf(::HomeViewModel)
```

#### **Compose**

```kotlin
@Composable
fun Home(viewModel: HomeViewModel = koinViewModel()) {
    val welcome by viewModel.welcome.collectAsStateWithLifecycle()
    Text(welcome)
}

// Or directly — recomposes when a publish changes the value:
val maxItems by RemoteConfig.instance.collectLongAsState(RConfigKeys.MAX_ITEMS)
```

#### **suspend / one-off**

```kotlin
suspend fun refresh(): Boolean = remoteConfig.fetchAndActivate()   // true when new values were applied
val max = remoteConfig.getLong(RConfigKeys.MAX_ITEMS)              // current active value
val source = remoteConfig.getValue(RConfigKeys.MAX_ITEMS).source   // STATIC · DEFAULT · REMOTE
```

<!-- tabs:end -->

Every flow re-emits only when an **activation** changes that value — a fetch alone never changes what the app
sees. `start(scope)` and `applyUpdates()` activate each realtime update for you; leave them out to control
activation yourself (call `activate()` when a screen can take new values).
