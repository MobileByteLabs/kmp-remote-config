import com.vanniktech.maven.publish.JavadocJar
import com.vanniktech.maven.publish.KotlinMultiplatform
import org.jetbrains.kotlin.gradle.ExperimentalKotlinGradlePluginApi
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.kotlinxSerialization)
    alias(libs.plugins.android.kotlin.multiplatform.library)
    alias(libs.plugins.vanniktech.mavenPublish)
    id("io.github.mobilebytelabs.remoteconfig.dokka")
    id("io.github.mobilebytelabs.remoteconfig.kover")
    alias(libs.plugins.binaryCompatibilityValidator)
}

group = "io.github.mobilebytelabs"
version = providers.gradleProperty("kmpremoteconfig.version").get()

@OptIn(ExperimentalKotlinGradlePluginApi::class)
kotlin {
    // Toolchain 21, not just jvmTarget 21.
    //
    // `jvmTarget` controls the bytecode we EMIT; it says nothing about the JDK that RUNS the
    // tests. Gradle here launches on JDK 17, so with target-only the suite still failed with
    // UnsupportedClassVersionError the moment it touched KmpToolkit's Java-21 classes — the
    // exact error the raise was meant to remove. Declaring the toolchain makes the compile and
    // test JVMs explicit instead of inheriting whatever JDK started the daemon.
    jvmToolchain(21)

    applyDefaultHierarchyTemplate()

    android {
        namespace = "com.mobilebytelabs.remoteconfig"
        compileSdk =
            libs.versions.android.compileSdk
                .get()
                .toInt()
        minSdk =
            libs.versions.android.minSdk
                .get()
                .toInt()

        withJava()

        withHostTestBuilder {}.configure {
            // Host tests run against the stub android.jar, where `android.util.Log` (the SDK's
            // Android log sink) throws "not mocked" unless stubs return defaults.
            isReturnDefaultValues = true
        }

        withDeviceTestBuilder {
            sourceSetTreeName = "test"
        }

        compilerOptions {
            // JVM 21, raised from 11 (2026-10-09).
            //
            // KmpToolkit publishes its JVM artifacts at Java 21 — cmp-observe already, and
            // cmp-open-url which the ActionDispatcher needs so a dashboard-authored CTA opens
            // something. At JVM 11 those classes cannot load: cmp-observe's already degrades
            // silently (RemoteConfigService catches the UnsupportedClassVersionError and falls
            // back on the SDK version header), and cmp-open-url would have been a hard failure
            // on the CTA path plus untestable, since this module's suite runs on the JVM.
            //
            // The cost is deliberate and is the operator's call: consumers on JVM 11-20 can no
            // longer take this library. Raising the floor was chosen over shipping CTAs that
            // only work on three of six platforms.
            jvmTarget = JvmTarget.JVM_21
        }
        androidResources.enable = true
    }

    iosArm64()
    iosSimulatorArm64()

    macosArm64()

    // Headless families, added by E2 (2026-09-12) once the Compose surface moved to
    // cmp-remote-config-compose. This is the point of the split: a server, a CLI or a watch
    // complication can now evaluate a flag without a renderer on the class path.
    //
    // ABSENT, measured rather than assumed:
    //   iosX64 / macosX64            — Compose 1.12.0 publishes no artifact (they would be fine
    //                                  here, but cmp-remote-config-compose could not follow).
    //   watchosArm32 / watchosDeviceArm64 / linuxArm64
    //                                — `postgrest-kt` 3.2.6 publishes no artifact for exactly
    //                                  these three. It DOES publish for linuxX64, mingwX64, tvOS
    //                                  and the remaining watchOS archs, which is why they are here.
    //   wasmWasi                     — koin-core has no wasmWasi artifact (the same gap that made
    //                                  `koinMain` necessary elsewhere in this toolkit).
    watchosX64()
    watchosArm64()
    watchosSimulatorArm64()

    tvosX64()
    tvosArm64()
    tvosSimulatorArm64()

    linuxX64()
    mingwX64()

    jvm()

    js {
        // `@mobilebytelabs/rconfig`: the web-only skin (web/RConfigJs.kt + DomTemplateRenderer.kt)
        // as an ES library with TypeScript definitions. Built locally, never published from here.
        outputModuleName.set("rconfig")
        useEsModules()
        browser()
        nodejs()
        binaries.library()
        generateTypeScriptDefinitions()
        compilations["main"].packageJson { name = "@mobilebytelabs/rconfig" }
    }

    @OptIn(org.jetbrains.kotlin.gradle.ExperimentalWasmDsl::class)
    wasmJs {
        browser()
    }

    compilerOptions {
        freeCompilerArgs.add("-Xexpect-actual-classes")
    }

    sourceSets {
        // `Settings()` (multiplatform-settings' no-arg factory) is not declared for every target
        // this module now builds, so the default argument on RemoteConfigLocalStore /
        // DeviceIdProvider is supplied per platform via `defaultSettings()`. Two flavours only:
        // a platform-backed store where one exists, an in-memory one where the OS has none.
        val bundledSettingsMain = create("bundledSettingsMain").apply { dependsOn(getByName("commonMain")) }
        // `Settings()` with no arguments lives in multiplatform-settings-NO-ARG, a separate
        // artifact. It used to arrive transitively through supabase-postgrest; deleting the
        // Supabase transport in the 5.0.0 migration removed it and this source set stopped
        // compiling. Declared explicitly now — relying on a transport dependency to supply a
        // storage factory was never intentional.
        bundledSettingsMain.dependencies { implementation(libs.multiplatform.settings.no.arg) }
        listOf("androidMain", "jvmMain", "appleMain").forEach {
            getByName(it).dependsOn(bundledSettingsMain)
        }

        // js / wasmJs get their OWN flavour rather than joining either of the two above.
        // `Settings()` IS declared for them, so this source set exists for a different reason than
        // inMemorySettingsMain: multiplatform-settings' no-delegate branch evaluates the bare
        // identifier `localStorage`, a BROWSER global. Under Node — SSR, jsNodeTest, any
        // server-side host — that is a ReferenceError thrown at CONSTRUCTION, so the SDK fails to
        // initialise at all instead of merely losing persistence. The fallback must not reach
        // android/jvm/apple: there, a throwing `Settings()` is a real fault worth surfacing, not
        // something to downgrade silently into a store that forgets on restart.
        val webSettingsMain = create("webSettingsMain").apply { dependsOn(getByName("commonMain")) }
        webSettingsMain.dependencies { implementation(libs.multiplatform.settings.no.arg) }
        listOf("jsMain", "wasmJsMain").forEach { getByName(it).dependsOn(webSettingsMain) }

        // The Java skin (`com.mobilebytelabs.remoteconfig.java.RConfig`): callbacks instead of
        // suspend, for Java apps on Android and on the desktop JVM.
        val javaFacadeMain = create("javaFacadeMain").apply { dependsOn(getByName("commonMain")) }
        listOf("androidMain", "jvmMain").forEach { getByName(it).dependsOn(javaFacadeMain) }

        val inMemorySettingsMain = create("inMemorySettingsMain").apply { dependsOn(getByName("commonMain")) }
        listOf("linuxMain", "mingwMain").forEach { getByName(it).dependsOn(inMemorySettingsMain) }

        // HEADLESS. Every Compose-bound dependency moved to cmp-remote-config-compose along with
        // the code that used it — material3 / runtime / foundation / ui / materialIconsExtended,
        // navigation-compose, the two lifecycle-compose artifacts, koin-compose-viewmodel and the
        // two Coil artifacts. What is left resolves for all 15 targets.
        commonMain.dependencies {

            // Reports this library's lifecycle to hooks the consumer registered. Pure stdlib since
            // the Firebase hooks moved to cmp-observe-firebase — 2 classpath lines, no transitive SDK.
            implementation(libs.cmp.observe)
            // HTTP transport to the rconfig control plane (/v1/configs, /v1/events).
            // supabase-postgrest was removed in the 5.0.0 migration: the SDK no longer talks
            // to a consumer's Supabase project directly. The HttpClient is INJECTED, so this
            // module pulls no platform engine of its own and stays testable with MockEngine.
            implementation(libs.ktor.client.core)
            implementation(libs.ktor.client.content.negotiation)
            implementation(libs.ktor.serialization.kotlinx.json)

            // Serialization — `api`, NOT `implementation`.
            //
            // The public surface exposes kotlinx-serialization types: `remoteConfigDefaults`
            // returns a JsonObject, `RemoteConfigItem.payload` IS one, and the typed getters
            // take and return them. With `implementation` those types are absent from a
            // consumer's compile classpath and the integration the onboarding wizard prints
            // does not compile — which is exactly what the sample module hit on its first
            // build. A dependency that appears in your API is part of your API.
            api(libs.kotlinx.serialization.json)

            // DI
            implementation(libs.koin.core)

            // Logging

            // Local storage — `api`: `Settings` is in the public surface (RemoteConfigLocalStore,
            // DeviceIdProvider, appSettings), same reasoning as serialization above.
            api(libs.multiplatform.settings)

            // Coroutines
            implementation(libs.kotlinx.coroutines.core)
        }

        commonTest.dependencies {
            implementation(libs.kotlin.test)
            implementation(libs.ktor.client.mock)
            implementation(libs.kotlinx.coroutines.test)
            // MapSettings: an in-memory store two RemoteConfig instances can share, to prove
            // activated values survive a restart.
            implementation(libs.multiplatform.settings.test)
        }

        // ServerRemoteConfigLiveTest talks to the deployed plane when given a token; tests only.
        jvmTest.dependencies { implementation(libs.ktor.client.cio) }
    }
}

mavenPublishing {
    // Bundle Dokka v2 HTML output inside -javadoc.jar so consumers browsing
    // Maven Central artifacts get real API docs rather than an empty jar.
    // Task name is the Dokka v2 ID; the DokkaConventionPlugin in build-logic
    // registers it via `org.jetbrains.dokka` + DokkaExtension.
    configure(
        KotlinMultiplatform(
            javadocJar = JavadocJar.Dokka("dokkaGeneratePublicationHtml"),
            sourcesJar = true,
        ),
    )
    signAllPublications()

    pom {
        name = "CMP Remote Config"
        description = "Cross-platform remote config and messaging module for KMP apps"
        inceptionYear = "2026"
        url = "https://github.com/MobileByteLabs/kmp-remote-config/"

        licenses {
            license {
                name = "The Apache License, Version 2.0"
                url = "https://www.apache.org/licenses/LICENSE-2.0.txt"
                distribution = "repo"
            }
        }

        developers {
            developer {
                id = "therajanmaurya"
                name = "Rajan Maurya"
                url = "https://github.com/therajanmaurya"
            }
        }

        scm {
            url = "https://github.com/MobileByteLabs/kmp-remote-config/"
            connection = "scm:git:git://github.com/MobileByteLabs/kmp-remote-config.git"
            developerConnection = "scm:git:ssh://git@github.com/MobileByteLabs/kmp-remote-config.git"
        }
    }
}

// Library Runtime Observability — auto-generate CmpMetadata.kt for cmp-observe hooks (epic 2026-05-30)
apply(from = "$rootDir/cmp-observe-metadata.gradle.kts")

// The live server-SDK test reads these; as task inputs, a run for another device or environment
// is a new run instead of the last one replayed from the build cache.
tasks.withType<Test>().configureEach {
    listOf("APP", "DEVICE", "ENV", "KEY", "TOKEN_FILE").forEach {
        inputs.property("RCONFIG_LIVE_$it", providers.environmentVariable("RCONFIG_LIVE_$it").orElse(""))
    }
}
