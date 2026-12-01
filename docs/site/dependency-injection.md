# Initialise once, use anywhere

> One `RemoteConfig` per app. Create it once — by hand, with Koin, Hilt or Dagger — then inject it or reach it directly, wherever you need it.

The SDK owns a single instance per process. Every way of creating it goes through
`RemoteConfig.initialize(options, httpClient)`, and every way of reaching it returns **that same object**:

| Created by | Then used as |
|---|---|
| `RemoteConfig.initialize(…)` at startup | `RemoteConfig.instance` anywhere |
| Koin `remoteConfig(options)` in a module | `koinInject<RemoteConfig>()`, constructor injection, `get()` — **and** `RemoteConfig.instance` |
| Hilt / Dagger `@Provides` calling `RemoteConfig.initialize` | `@Inject constructor(remoteConfig: RemoteConfig)` — **and** `RemoteConfig.instance` |

So a ViewModel can take it by constructor, a composable can inject it, a WorkManager job can read
`RemoteConfig.instance` — and they all see the same values, share one realtime connection and one analytics queue.
The template hosts (`RConfigTemplateHost()`, `RConfigViews.templateHost(context)`, `RConfigSwing.templatePanel()`)
render from it with no argument.

## 1. Options — in one place

```kotlin
val rconfigOptions = RConfigOptions(
    publishableKey = "rck_live_…",          // public; bound to your package and signing certificate
    packageName = "com.example.app",       // the id registered under Platforms
    // appVersion: read from the app on Android (versionName) and iOS; pass it on desktop and web
).apply {
    defaults = mapOf("welcome_message" to "Hello", "max_items" to 20)
}
```

## 2. Create it — pick your wiring

<!-- tabs:start -->

#### **Koin**

```kotlin
val appModule = module {
    remoteConfig(rconfigOptions)   // binds RemoteConfig + RConfigCore, created when Koin starts
}

startKoin { modules(appModule /*, … */) }
```

The module uses the `HttpClient` already in your graph when there is one (your timeouts, pinning, logging) and
otherwise one on the Ktor engine on your classpath. It is created eagerly, so `RemoteConfig.instance` works as
soon as `startKoin` returns.

#### **Hilt**

```kotlin
@Module
@InstallIn(SingletonComponent::class)
object RConfigModule {
    @Provides
    @Singleton
    fun remoteConfig(): RemoteConfig = RemoteConfig.initialize(rconfigOptions, HttpClient(OkHttp))
}
```

#### **Dagger**

```kotlin
@Module
object RConfigModule {
    @Provides
    @Singleton
    fun remoteConfig(): RemoteConfig = RemoteConfig.initialize(rconfigOptions, HttpClient(OkHttp))
}

@Singleton
@Component(modules = [RConfigModule::class /*, … */])
interface AppComponent { /* … */ }
```

#### **Manual**

```kotlin
class App : Application() {
    override fun onCreate() {
        super.onCreate()
        RemoteConfig.initialize(rconfigOptions, HttpClient(OkHttp))
    }
}
```

A second `initialize` returns the first instance and ignores its arguments, so calling it from two places is safe.

<!-- tabs:end -->

## 3. Keep it fresh

Fetch at start and apply realtime updates — once, at app level:

```kotlin
// Android: while the app is in the foreground (the socket closes in the background)
val app = ProcessLifecycleOwner.get()
app.lifecycleScope.launch {
    app.repeatOnLifecycle(Lifecycle.State.STARTED) {
        remoteConfig.fetchAndActivate()
        remoteConfig.applyUpdates()          // suspends, activating each live update
    }
}

// Anywhere with a scope (desktop main, a Compose root):
remoteConfig.start(scope)                   // = fetchAndActivate() then applyUpdates()
```

`rconfig init` generates this as `RemoteConfig.syncWhileForeground()` for Android projects.

## 4. Use it — injected or direct

<!-- tabs:start -->

#### **ViewModel**

```kotlin
class HomeViewModel(remoteConfig: RemoteConfig) : ViewModel() {      // @Inject constructor with Hilt/Dagger
    val welcome: StateFlow<String> = remoteConfig.stringFlow("welcome_message")
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), "")
}

// Koin
val viewModels = module { viewModelOf(::HomeViewModel) }
```

#### **Compose**

```kotlin
@Composable
fun Home(viewModel: HomeViewModel = koinViewModel()) {          // or hiltViewModel()
    val welcome by viewModel.welcome.collectAsStateWithLifecycle()
    Text(welcome)
}

// Or straight from the instance, without a ViewModel:
@Composable
fun Banner(remoteConfig: RemoteConfig = koinInject()) {          // or RemoteConfig.instance
    val enabled by remoteConfig.collectBooleanAsState("banner_enabled")
    if (enabled) PromoBanner()
}
```

#### **Views**

```kotlin
class HomeActivity : AppCompatActivity() {
    private val viewModel: HomeViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.welcome.collect { binding.title.text = it }
            }
        }
    }
}
```

#### **Anywhere else**

```kotlin
// A repository, a worker, a use case — injected like any dependency, or:
val limit = RemoteConfig.instance.getLong("max_items")

// suspend, when you need a fresh value now:
suspend fun refresh(): Boolean = RemoteConfig.instance.fetchAndActivate()
```

<!-- tabs:end -->

## Testing

Construct a `RemoteConfig` directly with a Ktor `MockEngine` and your own scope, or bind a fake in your DI test
module. Between tests that go through `initialize`, call `RemoteConfig.resetForTesting()`.
