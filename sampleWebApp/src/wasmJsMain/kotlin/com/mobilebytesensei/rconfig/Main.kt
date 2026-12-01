package com.mobilebytesensei.rconfig

import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.window.ComposeViewport
import io.ktor.client.HttpClient
import io.ktor.client.engine.js.Js

/** `./gradlew :sampleWebApp:wasmJsBrowserDevelopmentRun` */
@OptIn(ExperimentalComposeUiApi::class)
fun main() {
    initRemoteConfig(
        // On the web the key is visible in the bundle no matter where it is read from — which
        // is fine, because a publishable key is not a secret. What protects it is the package
        // binding the server checks on every request.
        publishableKey = SAMPLE_KEY,
        platform = "web",
        appVersion = "1.0.0",
        httpClient = HttpClient(Js),
    )

    ComposeViewport(viewportContainerId = "composeTarget") { App() }
}
