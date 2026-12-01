package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.local.DeviceIdProvider
import com.mobilebytelabs.remoteconfig.local.RemoteConfigLocalStore
import com.mobilebytelabs.remoteconfig.local.appSettings
import com.mobilebytelabs.remoteconfig.network.CustomSignals
import com.mobilebytelabs.remoteconfig.network.RemoteConfigService
import com.mobilebytelabs.remoteconfig.platform.PlatformIdentity
import com.russhwolf.settings.Settings
import io.ktor.client.HttpClient
import io.ktor.util.date.GMTDate
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.jvm.JvmOverloads

/** The control plane every key talks to unless [RConfigOptions.baseUrl] says otherwise. */
const val RCONFIG_DEFAULT_BASE_URL: String = "https://gohifhjcvsawcdhcpbkw.supabase.co/functions/v1"

/**
 * What a non-Kotlin host (Java, Swift, JavaScript) supplies to start the SDK.
 *
 * Plain mutable properties rather than a DSL, so it reads the same from every language:
 * `options.setPlatform("android")` in Java, `options.platform = "ios"` in Swift and JS.
 */
class RConfigOptions @JvmOverloads constructor(
    val publishableKey: String,
    val packageName: String,
    /** Blank → read from the platform (Android `versionName`, Apple `CFBundleShortVersionString`); required on JVM and web. */
    val appVersion: String = "",
) {
    /** `android`, `ios`, `desktop` or `web`; blank → detected from the running platform. */
    var platform: String = ""
    var baseUrl: String = RCONFIG_DEFAULT_BASE_URL

    /** In-app defaults: String, Boolean or a number per key. */
    var defaults: Map<String, Any?> = emptyMap()

    /** Custom targeting signals (Firebase's `setCustomSignals`). */
    var signals: Map<String, Any?> = emptyMap()

    /**
     * Targeting overrides; each defaults to what the platform reports. [certDigest] only for Play App
     * Signing, where the digest the device sees is not the one registered.
     */
    var certDigest: String? = null
    var buildNumber: String? = null
    var locale: String? = null
    var region: String? = null
}

/**
 * The one wiring every platform skin shares — `RConfig` for Java, `RConfigApple` for Swift, the
 * `@JsExport` `RConfig` for the web — so none of them re-derives the service, store and device id.
 *
 * The HttpClient is still the caller's: this module deliberately ships no engine.
 */
class RConfigCore(
    val options: RConfigOptions,
    httpClient: HttpClient,
    /** Where activated values, the device id and the outbox live; per app by default. */
    val settings: Settings = appSettings(options.packageName),
) {
    val store: RemoteConfigLocalStore = RemoteConfigLocalStore(settings)
    val deviceIdProvider: DeviceIdProvider = DeviceIdProvider(settings)
    val deviceId: String = deviceIdProvider.getDeviceId()
    val signals: CustomSignals = CustomSignals().apply { set(options.signals) }

    val service: RemoteConfigService = RemoteConfigService(
        baseUrl = options.baseUrl,
        publishableKey = options.publishableKey,
        packageName = options.packageName,
        platform = options.platform.ifBlank { PlatformIdentity.platform },
        appVersion = options.appVersion.ifBlank {
            requireNotNull(PlatformIdentity.appVersion) { "RConfigOptions.appVersion is required on this platform" }
        },
        httpClient = httpClient,
        certDigest = options.certDigest ?: PlatformIdentity.signingDigest,
        deviceId = deviceId,
        buildNumber = options.buildNumber ?: PlatformIdentity.buildNumber,
        osVersion = PlatformIdentity.osVersion,
        locale = options.locale ?: PlatformIdentity.locale,
        region = options.region ?: PlatformIdentity.region,
        firstOpenMs = store.firstOpenMs(GMTDate().timestamp),
        signals = signals,
    )

    val evaluator: RemoteConfigEvaluator = RemoteConfigEvaluator(store)
    val remoteConfig: RemoteConfig = RemoteConfig(service, store, defaultsToJson(options.defaults))
}

/** Map → defaults JSON. Anything that is not a String, Boolean or number is refused, not coerced. */
fun defaultsToJson(defaults: Map<String, Any?>): JsonObject = JsonObject(
    defaults.mapValues { (key, v) ->
        when (v) {
            null -> JsonNull

            is String -> JsonPrimitive(v)

            is Boolean -> JsonPrimitive(v)

            is Number -> JsonPrimitive(v)

            is JsonElement -> v

            else -> throw IllegalArgumentException(
                "default '$key' must be a String, Boolean or number, was ${v::class.simpleName}",
            )
        }
    },
)
