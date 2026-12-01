// Composite build for kmp-remote-config convention plugins.
// Mirrors the worker-kmp build-logic/ pattern; consumed by the root build via
// `pluginManagement { includeBuild("build-logic") }` in the project settings.gradle.kts.

dependencyResolutionManagement {
    repositories {
        // Only Google's own groups — see the root settings.gradle.kts.
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
    versionCatalogs {
        create("libs") {
            from(files("../gradle/libs.versions.toml"))
        }
    }
}

rootProject.name = "build-logic"
include(":convention")
