plugins {
    kotlin("multiplatform")
    id("com.android.library")
}

kotlin {
    androidTarget()
    iosArm64()
    jvm("desktop")
    sourceSets {
        commonMain.dependencies {
            implementation("io.ktor:ktor-client-core:3.2.1")
        }
    }
}
