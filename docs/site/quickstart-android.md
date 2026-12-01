# Android only

> Kotlin with Hilt, Koin, Dagger or no DI — Compose or Views — and a Java API for Java apps.

?> **Fastest path:** `rconfig init` detects your DI and UI toolkit and writes this setup for you.

## 1. Dependencies

```kotlin
// app/build.gradle.kts
dependencies {
    implementation("io.github.mobilebytelabs:cmp-remote-config:5.0.0")
    implementation("io.github.mobilebytelabs:cmp-remote-config-compose:5.0.0")   // templates (Compose or Views)
    implementation("io.ktor:ktor-client-okhttp:3.2.1")
    implementation("androidx.lifecycle:lifecycle-process:2.8.7")                 // foreground-only sync
}
```

The library is Java 21 bytecode: compile with a Java 21 toolchain. Register your package and signing fingerprints
(`./gradlew signingReport`) under **Platforms** — a copied key is refused from any other app.

## 2. Options

```kotlin
object RConfigKeys { const val WELCOME_MESSAGE = "welcome_message" }

val rconfigOptions = RConfigOptions("rck_live_…", "com.example.app").apply {   // version: read from versionName
    defaults = mapOf(RConfigKeys.WELCOME_MESSAGE to "Hello")
}
```

## 3. Initialise once

<!-- tabs:start -->

#### **Hilt**

```kotlin
@Module
@InstallIn(SingletonComponent::class)
object RConfigModule {
    @Provides
    @Singleton
    fun remoteConfig(): RemoteConfig = RemoteConfig.initialize(rconfigOptions, HttpClient(OkHttp))
}

@HiltAndroidApp
class App : Application() {
    @Inject lateinit var remoteConfig: RemoteConfig
    override fun onCreate() { super.onCreate(); remoteConfig.syncWhileForeground() }
}
```

#### **Koin**

```kotlin
val rconfigModule = module { remoteConfig(rconfigOptions) }

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        startKoin { androidContext(this@App); modules(rconfigModule, appModule) }
        get<RemoteConfig>().syncWhileForeground()
    }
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
// add RConfigModule to your @Component(modules = […]), inject RemoteConfig into App, then syncWhileForeground()
```

#### **No DI**

```kotlin
class App : Application() {
    override fun onCreate() {
        super.onCreate()
        RemoteConfig.initialize(rconfigOptions, HttpClient(OkHttp)).syncWhileForeground()
    }
}
// RemoteConfig.instance anywhere afterwards
```

<!-- tabs:end -->

`syncWhileForeground()` — fetch on foreground, apply live updates while visible, close the socket in the background:

```kotlin
fun RemoteConfig.syncWhileForeground() {
    val app = ProcessLifecycleOwner.get()
    app.lifecycleScope.launch {
        app.repeatOnLifecycle(Lifecycle.State.STARTED) {
            fetchAndActivate()
            applyUpdates()
        }
    }
}
```

## 4. Read values

```kotlin
@HiltViewModel                                    // Koin: viewModelOf(::HomeViewModel)
class HomeViewModel @Inject constructor(remoteConfig: RemoteConfig) : ViewModel() {
    val welcome: StateFlow<String> = remoteConfig.stringFlow(RConfigKeys.WELCOME_MESSAGE)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), "")
}
```

<!-- tabs:start -->

#### **Compose**

```kotlin
@Composable
fun HomeScreen(viewModel: HomeViewModel = hiltViewModel()) {     // koinViewModel() with Koin
    val welcome by viewModel.welcome.collectAsStateWithLifecycle()
    Text(welcome)
}

// Once at the root: server-driven dialogs, sheets and banners
setContent { AppTheme { AppNavHost(); RConfigTemplateHost() } }
```

#### **Views**

```kotlin
@AndroidEntryPoint
class HomeActivity : AppCompatActivity() {
    private val viewModel: HomeViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(binding.root)
        addContentView(RConfigViews.templateHost(this), ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.welcome.collect { binding.title.text = it }
            }
        }
    }
}
```

#### **Java**

```java
RConfigOptions options = new RConfigOptions("rck_live_…", "com.example.app");   // version from versionName
options.setDefaults(Map.of("welcome_message", "Hello"));
RConfig rc = RConfig.initialize(options);            // same single instance as RemoteConfig.instance

rc.fetchAndActivate((changed, error) -> title.setText(rc.getString("welcome_message")));
rc.addOnConfigUpdateListener(keys -> { rc.activate(); title.setText(rc.getString("welcome_message")); });
container.addView(RConfigViews.templateHost(this, rc));
```

Callbacks arrive on the main thread. With Hilt/Dagger, `@Provides @Singleton static RConfig rconfig()` returning
`RConfig.initialize(options)` makes it injectable.

<!-- tabs:end -->
