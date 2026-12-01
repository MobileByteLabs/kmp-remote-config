plugins {
    kotlin("multiplatform")
    id("com.android.application")
    id("org.jetbrains.compose")
    id("org.jetbrains.kotlin.plugin.compose")
}

kotlin {
    androidTarget()
    iosArm64()
    jvm("desktop")
    sourceSets {
        commonMain.dependencies {
            implementation("io.insert-koin:koin-compose:4.1.1")
            implementation("io.ktor:ktor-client-core:3.2.1")
        }
    }
}

android {
    namespace = "com.example.trips"
    defaultConfig {
        applicationId = "com.example.trips"
    }
}
