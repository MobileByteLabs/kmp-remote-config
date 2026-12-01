// The desktop-only, plain Java + Swing sample: values through the Java facade, delivered templates
// in the library's ComposePanel. No Kotlin in the app itself.
plugins {
    java
    application
}

java { toolchain { languageVersion.set(JavaLanguageVersion.of(21)) } }

// Compose Desktop's Skia runtime for the machine running the sample.
val composeOs: String =
    run {
        val os = System.getProperty("os.name").lowercase()
        val arm = System.getProperty("os.arch").let { it == "aarch64" || it == "arm64" }
        when {
            os.contains("mac") -> if (arm) "macos-arm64" else "macos-x64"
            os.contains("win") -> "windows-x64"
            else -> if (arm) "linux-arm64" else "linux-x64"
        }
    }

dependencies {
    implementation(project(":cmp-remote-config"))
    implementation(project(":cmp-remote-config-compose"))
    implementation("org.jetbrains.compose.desktop:desktop-jvm-$composeOs:${libs.versions.compose.multiplatform.get()}")
    // The engine RConfig.initialize() picks up from the classpath.
    implementation(libs.ktor.client.cio)
}

application { mainClass.set("com.mobilebytesensei.rconfig.swing.Main") }

// A plain-Java consumer of a KMP project has no Kotlin platform attribute, so Gradle picked a
// Dokka-internal variant for the runtime classpath. Ask for the JVM one explicitly.
configurations.matching { it.name == "compileClasspath" || it.name == "runtimeClasspath" }.configureEach {
    attributes.attribute(
        org.jetbrains.kotlin.gradle.plugin.KotlinPlatformType.attribute,
        org.jetbrains.kotlin.gradle.plugin.KotlinPlatformType.jvm,
    )
}
