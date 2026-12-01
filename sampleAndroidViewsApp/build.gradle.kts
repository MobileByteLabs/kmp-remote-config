// The Android-only, Java + XML sample: no Kotlin, no Compose in the app itself. Parameters come
// through the Java facade (com.mobilebytelabs.remoteconfig.java.RConfig); delivered templates
// render in a ComposeView supplied by the library (RConfigViews.templateHost).
plugins {
    alias(libs.plugins.android.application)
}

android {
    namespace = "com.mobilebytesensei.rconfig.views"
    compileSdk =
        libs.versions.android.compileSdk
            .get()
            .toInt()

    defaultConfig {
        applicationId = "com.mobilebytesensei.rconfig.views"
        minSdk =
            libs.versions.android.minSdk
                .get()
                .toInt()
        targetSdk =
            libs.versions.android.compileSdk
                .get()
                .toInt()
        versionCode = 1
        versionName = "1.0.0"
    }
    buildTypes { getByName("release") { isMinifyEnabled = false } }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
    packaging { resources { excludes += "/META-INF/{AL2.0,LGPL2.1}" } }
}

dependencies {
    implementation(project(":cmp-remote-config"))
    implementation(project(":cmp-remote-config-compose"))
    implementation(libs.androidx.activity)
    // The engine RConfig.initialize() picks up from the classpath.
    implementation(libs.ktor.client.okhttp)
}

// Gradle itself runs on JDK 17; the libraries are Java 21 bytecode, so javac must be 21 too.
java { toolchain { languageVersion.set(JavaLanguageVersion.of(21)) } }
