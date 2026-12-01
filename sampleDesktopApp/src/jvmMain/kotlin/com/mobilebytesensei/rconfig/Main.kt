package com.mobilebytesensei.rconfig

import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import io.ktor.client.HttpClient
import io.ktor.client.engine.cio.CIO

/** `./gradlew :sampleDesktopApp:run` */
fun main() {
    // The sample's own desktop TEST key, committed because a publishable key is public — it
    // ships inside the binary either way. `error()` here used to make `:sampleDesktopApp:run`
    // fail out of the box, which is the wrong first experience for the module whose whole job
    // is to run immediately.
    //
    // The env var still wins, so pointing the sample at another app needs no edit.
    val publishableKey = System.getenv("RCONFIG_PUBLISHABLE_KEY")
        ?: SAMPLE_KEY

    initRemoteConfig(
        publishableKey = publishableKey,
        platform = "desktop",
        appVersion = "1.0.0",
        httpClient = HttpClient(CIO),
    )

    application {
        Window(
            onCloseRequest = ::exitApplication,
            title = "rconfig sample · ${SampleConfig.APPLICATION_ID}",
            state = rememberWindowState(size = DpSize(520.dp, 700.dp)),
        ) {
            App()
            // RCONFIG_CAPTURE=<png>: write this window to a PNG once it has settled (render proof).
            System.getenv("RCONFIG_CAPTURE")?.let { path ->
                androidx.compose.runtime.LaunchedEffect(Unit) {
                    kotlinx.coroutines.delay(12_000)
                    javax.imageio.ImageIO.write(
                        java.awt.Robot().createScreenCapture(window.bounds),
                        "png",
                        java.io.File(path),
                    )
                    println("captured $path")
                }
            }
        }
    }
}
