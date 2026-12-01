---
title: "Getting started"
description: "Add rconfig to a Kotlin Multiplatform, Android, iOS, desktop or web app — one SDK, an idiomatic API per platform, a working sample for each."
---

# Getting started

You need a **publishable key** from the dashboard (*Keys* → *Issue*). Use the `rck_test_…` key in
debug builds — it skips attestation — and the `rck_live_…` key in release builds. A publishable
key is not a secret; the server binds it to your package name.

Every project type uses the same SDK underneath: one store, one device id, one set of
defaults → remote values. Only the surface changes.

| Project type | Add | API | Sample |
|---|---|---|---|
| Kotlin Multiplatform (Android · iOS · desktop · web) | Gradle `cmp-remote-config-compose` | Kotlin, `suspend` | `sample/` + `sampleAndroidApp` · `sampleIosApp` · `sampleDesktopApp` · `sampleWebApp` · `sample-headless` |
| Android only (Java or Kotlin, Views) | Gradle `cmp-remote-config` + `-compose` + a Ktor engine | `com.mobilebytelabs.remoteconfig.java.RConfig` (callbacks) | `sampleAndroidViewsApp` (Java + XML) |
| iOS only (Swift / SwiftUI) | Swift Package or CocoaPods | `RConfig` (async/await) | `sampleIosNativeApp` |
| Desktop only (JVM, Swing) | Gradle, same as Android | `RConfig` (callbacks on the AWT thread) | `sampleSwingApp` (Java + Swing) |
| Web only (TypeScript / JavaScript) | npm tarball `@mobilebytelabs/rconfig` | `RConfig` (Promises) + `renderTemplates()` | `sampleWebTs` |

Nothing is published to a registry from this repository yet; each section shows how to build the
artifact locally until it is.

## Kotlin Multiplatform

```kotlin
// libs.versions.toml → cmp-remote-config-compose = { module = "io.github.mobilebytelabs:cmp-remote-config-compose", version = "5.0.0" }
startKoin {
    modules(module {
        remoteConfig {
            publishableKey = "rck_test_…"
            packageName = "com.example.app"
            appVersion = "1.0.0"
            httpClient = HttpClient()   // your platform engine
        }
    })
}

@Composable fun Root() { RemoteConfigHost() }   // renders delivered templates
```

Parameters (`RemoteConfig.fetchAndActivate()`, `getString`, …) are covered in
[REMOTE_CONFIG.md](REMOTE_CONFIG.md); the full wiring is in `sample/`.

## Android only — Java or Kotlin with Views

```kotlin
dependencies {
    implementation("io.github.mobilebytelabs:cmp-remote-config:5.0.0")
    implementation("io.github.mobilebytelabs:cmp-remote-config-compose:5.0.0") // only for templates
    implementation("io.ktor:ktor-client-okhttp:3.2.1")                          // the HTTP engine
}
```

```java
RConfigOptions options = new RConfigOptions("rck_test_…", "com.example.app", BuildConfig.VERSION_NAME);
options.setDefaults(Map.of("checkout_copy", "Proceed to checkout"));
RConfig rc = RConfig.initialize(options);

rc.fetchAndActivate((changed, error) -> render(rc.getString("checkout_copy")));
rc.addOnConfigUpdateListener(keys -> { rc.activate(); render(rc.getString("checkout_copy")); });
container.addView(RConfigViews.templateHost(this, rc));   // dialogs / sheets / banners
```

Callbacks arrive on the main thread. Call `rc.flushEvents()` in `onStop`. The library is Java 21
bytecode, so the app compiles with a Java 21 toolchain. See `sampleAndroidViewsApp`.

## iOS only — Swift / SwiftUI

**Swift Package Manager.** Build the framework, then add this repository (or its directory) as a
package and depend on the `RConfig` product:

```bash
./gradlew :cmp-remote-config-compose:assembleRConfigCoreReleaseXCFramework
```

**CocoaPods.** `pod 'RConfig', :path => '<this repo>'` — the podspec vendors the same framework.

```swift
import RConfig

RConfig.configure(publishableKey: "rck_test_…", defaults: ["checkout_copy": "Proceed to checkout"])
let changed = try await RConfig.shared.fetchAndActivate()
let copy = RConfig.shared.string("checkout_copy")

for await keys in RConfig.shared.updates { RConfig.shared.activate() }   // after each publish
RConfigTemplateView()                                                    // in your SwiftUI tree
```

`packageName` defaults to the bundle id. See `sampleIosNativeApp` (`xcodegen` then open the project).

## Desktop only — JVM / Swing

Same dependencies and API as Android-only, with `ktor-client-cio` as the engine. Templates go in
`RConfigSwing.templatePanel(rc)`, a Swing component. Callbacks run on the AWT event thread. Each app
keeps its own store under the user's Java preferences, keyed by package name. See `sampleSwingApp`
(`./gradlew :sampleSwingApp:run`).

## Web only — TypeScript / JavaScript

```bash
cd sampleWebTs && npm run pack:sdk    # builds @mobilebytelabs/rconfig into vendor/*.tgz
npm install ./vendor/mobilebytelabs-rconfig.tgz
```

```ts
import { RConfig, renderTemplates } from "@mobilebytelabs/rconfig"

const rc = new RConfig("rck_test_…", "com.example.web", "1.0.0", { defaults: { checkout_copy: "Proceed to checkout" } })
await rc.fetchAndActivate()
rc.getString("checkout_copy")                       // + getBoolean, getNumber, getSource, keys
rc.onConfigUpdate(() => { rc.activate(); render() })
await renderTemplates(document.getElementById("banner")!, rc)   // all 14 templates, plain DOM
```

The package ships `rconfig.d.ts`. `renderTemplates` uses the same caps, dismissals and cooldowns as
the mobile SDK. It puts banners in your container, and dialogs and sheets in accessible overlays
(focus trap, Escape closes them). Override any `.rc-*` CSS rule to restyle. See `sampleWebTs`
(`npm start`, `npm run e2e`).
