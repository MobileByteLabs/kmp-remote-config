# Desktop only (JVM)

> Compose Desktop or Swing, Koin or no DI — the same Kotlin API, plus the Java API for Java apps.

```kotlin
dependencies {
    implementation("io.github.mobilebytelabs:cmp-remote-config:5.0.0")
    implementation("io.github.mobilebytelabs:cmp-remote-config-compose:5.0.0")   // templates
    implementation("io.ktor:ktor-client-cio:3.2.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-swing:1.11.0")      // Swing: Dispatchers.Main
}
```

```kotlin
val rconfigOptions = RConfigOptions("rck_live_…", "com.example.desk", appVersion = "2.1.0").apply {
    platform = "desktop"
    defaults = mapOf("welcome_message" to "Hello")
}
```

The version is required on desktop — there is no installer metadata to read it from.

## Initialise and use

<!-- tabs:start -->

#### **Compose Desktop**

```kotlin
fun main() = application {
    val remoteConfig = remember { RemoteConfig.initialize(rconfigOptions, HttpClient(CIO)) }  // or Koin: remoteConfig(rconfigOptions)
    Window(onCloseRequest = ::exitApplication) {
        LaunchedEffect(remoteConfig) { remoteConfig.start(this) }      // fetch, then live updates
        val welcome by remoteConfig.collectStringAsState("welcome_message")
        Text(welcome)
        RConfigTemplateHost()
    }
}
```

#### **Swing (Kotlin)**

```kotlin
fun main() {
    val remoteConfig = RemoteConfig.initialize(rconfigOptions, HttpClient(CIO))
    val scope = MainScope()                         // runs on the Swing thread
    remoteConfig.start(scope)
    SwingUtilities.invokeLater {
        val label = JLabel()
        scope.launch { remoteConfig.stringFlow("welcome_message").collect { label.text = it } }
        JFrame("App").apply {
            add(label, BorderLayout.NORTH)
            add(RConfigSwing.templatePanel(), BorderLayout.SOUTH)
            pack(); isVisible = true
        }
    }
}
```

#### **Java**

```java
RConfigOptions options = new RConfigOptions("rck_live_…", "com.example.desk", "2.1.0");
options.setPlatform("desktop");
RConfig rc = RConfig.initialize(options);
rc.fetchAndActivate((changed, error) -> label.setText(rc.getString("welcome_message")));
frame.add(RConfigSwing.templatePanel(rc), BorderLayout.SOUTH);
```

Callbacks arrive on the AWT event thread.

<!-- tabs:end -->

Each desktop app keeps its own store under the user's Java preferences, keyed by package name — two apps on one
machine never share values.
