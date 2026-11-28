package com.mobilebytesensei.rconfig

import com.mobilebytelabs.remoteconfig.local.DeviceIdProvider
import com.mobilebytelabs.remoteconfig.local.appSettings

import androidx.compose.runtime.Composable
import io.ktor.client.HttpClient

/**
 * The single composable every platform entry point calls, as the Kotlin Multiplatform wizard
 * lays it out: `App()` lives in the shared module and `MainActivity`, `MainViewController`,
 * the desktop `main()` and the web `main()` are four thin shells around it.
 *
 * The shells differ only in how a platform starts a UI — not in what the app IS — which is
 * exactly the separation that makes the integration below written once.
 */
@Composable
fun App(config: SampleRemoteConfig = requireConfig()) {
    SampleScreen(config)
}

/**
 * Built once per process by [initRemoteConfig] and read by [App].
 *
 * Deliberately not a Koin binding: `SampleRemoteConfig` needs a platform HttpClient engine,
 * which each entry point supplies, and threading that through DI would obscure the one thing
 * this sample exists to show.
 */
private var instance: SampleRemoteConfig? = null

/** Send queued analytics now. Every entry point calls this when the app leaves the foreground. */
suspend fun flushRemoteConfigEvents() {
    instance?.parameters?.flushEvents()
}

internal fun requireConfig(): SampleRemoteConfig =
    instance ?: error("call initRemoteConfig(...) from your platform entry point before App()")

/**
 * What every platform entry point calls first.
 *
 * @param publishableKey a `rck_test_…` key for a debug build — it skips attestation, because
 *   Play Integrity rejects debug and sideloaded builds and a developer could otherwise never
 *   run their own app. Ship the live key in a release build.
 * The device id is NOT a parameter either: it is the SDK's own [DeviceIdProvider] id, the same
 * one the `remoteConfig { }` module gives the ViewModel. This sample used to pass a platform id
 * (ANDROID_ID, identifierForVendor) here, which counted every install as TWO devices in the
 * analytics — found on a real device (parity sub-plan 06).
 *
 * Note what is NOT a parameter: the platform token and the android signing digest. The SDK
 * resolves both from [com.mobilebytelabs.remoteconfig.platform.PlatformIdentity], because a
 * caller who forgets the digest gets a silent serve-your-own-defaults failure rather than an
 * error — which is exactly what happened to this sample before the SDK took the job over.
 */
fun initRemoteConfig(
    publishableKey: String,
    platform: String,
    appVersion: String,
    httpClient: HttpClient,
) {
    // Once per PROCESS. An Activity's onCreate runs again whenever it is re-created while the process
    // lives — Back then reopen, a notification tap — and a second startKoin threw
    // KoinApplicationAlreadyStartedException: "keeps stopping" (found on device, sub-plan 04).
    if (instance != null) return
    initSampleKoin(publishableKey, platform, appVersion, httpClient)
    instance = SampleConfig.client(
        publishableKey = publishableKey,
        platform = platform,
        appVersion = appVersion,
        httpClient = httpClient,
        deviceId = DeviceIdProvider(appSettings(SampleConfig.APPLICATION_ID)).getDeviceId(),
    )
}
