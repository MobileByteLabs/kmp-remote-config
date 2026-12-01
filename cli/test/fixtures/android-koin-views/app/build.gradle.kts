plugins {
    id("com.android.application")
    kotlin("android")
}

android {
    namespace = "com.example.notes"
    defaultConfig {
        applicationId = "com.example.notes"
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("io.insert-koin:koin-android:4.1.1")
}
