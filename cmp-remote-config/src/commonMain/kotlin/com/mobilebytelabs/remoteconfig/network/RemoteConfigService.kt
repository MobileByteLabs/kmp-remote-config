package com.mobilebytelabs.remoteconfig.network

import com.mobilebytelabs.remoteconfig.cmpMetadata
import com.mobilebytelabs.remoteconfig.log.RConfigLogger
import com.mobilebytelabs.remoteconfig.model.RemoteConfigEnvelope
import com.mobilebytelabs.remoteconfig.platform.PlatformIdentity
import io.ktor.client.HttpClient
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.coroutines.cancellation.CancellationException

private const val TAG = "RemoteConfigService"

/** The outcome of a config fetch. Three states, deliberately — see [ConfigFetchResult.Rejected]. */
sealed interface ConfigFetchResult {
    /** The server answered. `envelope.configs` may legitimately be empty. */
    data class Success(val envelope: RemoteConfigEnvelope) : ConfigFetchResult

    /**
     * The server REFUSED this caller — `key_invalid`, `package_mismatch`, `platform_mismatch`,
     * `cert_mismatch`, `sdk_version_missing`, `rate_limited`, `attestation_*`.
     *
     * Kept distinct from an empty success on purpose. The previous implementation caught every
     * exception and returned `emptyList()`, so a revoked key and "nothing to show" looked
     * identical to the integrator — the precise failure mode this product exists to remove.
     */
    data class Rejected(val code: String, val status: Int) : ConfigFetchResult

    /** Transport failure. The caller should keep serving its cache rather than showing nothing. */
    data class Unavailable(val cause: String) : ConfigFetchResult
}

/**
 * Talks to the rconfig control plane.
 *
 * Replaces the KmpToolkit 3.5.28 implementation, which built a Supabase client from a
 * consumer-supplied url + anon key and read the `product_remote_config` table over PostgREST.
 * That table is not what the control plane serves and never was, so the dashboard could not
 * reach any device.
 *
 * The [HttpClient] is INJECTED rather than constructed here: it keeps this module free of a
 * platform engine dependency on all fifteen targets, and makes the transport testable with
 * `MockEngine` instead of a live server.
 */
class RemoteConfigService(
    private val baseUrl: String,
    private val publishableKey: String,
    private val packageName: String,
    private val platform: String,
    private val appVersion: String,
    private val httpClient: HttpClient,
    /** Android only; the server compares it against the key's registered cert digests. */
    private val certDigest: String? = null,
    /**
     * Stable per-install id, used SERVER-side to bucket this device for a staged rollout.
     *
     * Null is honest rather than convenient: the server excludes an unidentified caller from
     * any partial rollout instead of including it, so a missing id makes a staged rollout
     * reach fewer devices, never more.
     */
    private val deviceId: String? = null,
    /**
     * Targeting inputs for parameter conditions (build, OS version, locale, region). Resolved from
     * the platform by default; an app that knows better — a white-label build number, a locale
     * the user picked in-app — passes its own.
     */
    private val buildNumber: String? = PlatformIdentity.buildNumber,
    private val osVersion: String? = PlatformIdentity.osVersion,
    private val locale: String? = PlatformIdentity.locale,
    private val region: String? = PlatformIdentity.region,
    /** First launch of this install, recorded once by [RemoteConfigLocalStore.firstOpenMs]. */
    private val firstOpenMs: Long? = null,
    /** App-defined custom signals; read on every request, so a change applies at the next fetch. */
    private val signals: CustomSignals = CustomSignals(),
) {
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    /**
     * The value for `X-RC-SDK-Version`.
     *
     * Resolved defensively and cached: `cmpMetadata()` reaches into the external cmp-observe
     * artifact, and anything it throws — a class-version mismatch, a missing resource, an
     * initialisation order problem — would otherwise propagate out of EVERY fetch. A telemetry
     * helper must not be able to break config delivery, and the header must never be blank
     * because the server answers 403 sdk_version_missing rather than returning an empty set.
     */
    private val sdkVersion: String by lazy {
        try {
            cmpMetadata().version.takeIf { it.isNotBlank() && it != "UNKNOWN" } ?: FALLBACK_SDK_VERSION
        } catch (t: Throwable) {
            RConfigLogger.w(TAG) { "sdk version unavailable (${t::class.simpleName}); using fallback" }
            FALLBACK_SDK_VERSION
        }
    }

    /**
     * Fetch the configs this device should receive.
     *
     * `screen` scopes the request; null means "untargeted configs only", which is what the
     * server returns when the parameter is absent.
     *
     * @param templates bound the request to these template ids. EMPTY means "everything this
     *   caller is eligible for" — the historical behaviour, and what an unscoped host asks for.
     *   A screen hosting two templates has no use for the other thirteen, and shipping them
     *   anyway costs payload and hands the client content it can only discard.
     */
    suspend fun fetchConfigs(screen: String?, templates: Set<String> = emptySet()): ConfigFetchResult = try {
        val response: HttpResponse = httpClient.get("$baseUrl/v1-configs") {
            identityHeaders()
            if (screen != null) parameter("screen", screen)
            // Sorted so the same scope produces the same URL regardless of the order hosts
            // happened to compose in — otherwise an edge cache sees two URLs for one answer.
            if (templates.isNotEmpty()) parameter("templates", templates.sorted().joinToString(","))
        }
        if (response.status.isSuccess()) {
            json.decodeFromString<com.mobilebytelabs.remoteconfig.model.RemoteConfigEnvelope>(response.bodyAsText())
                .also { functionRegion = it.functionRegion ?: functionRegion }
                .let { ConfigFetchResult.Success(it) }
        } else {
            val code = response.errorCode()
            report("configs_rejected", mapOf("code" to code, "status" to response.status.value))
            ConfigFetchResult.Rejected(code, response.status.value)
        }
    } catch (e: CancellationException) {
        // Rethrown, never reported. `catch (e: Exception)` below swallows cancellation, and two
        // things go wrong when it does.
        //
        // The visible one: the ViewModel wraps this in `withTimeoutOrNull`, so a slow network
        // cancels the call — and a swallowed cancellation turns that timeout into
        // `configs_fetch_failed error=CancellationException`, telemetry that names the mechanism
        // instead of the cause and sends you looking for a transport bug that does not exist.
        //
        // The one that matters more: swallowing cancellation breaks structured concurrency. A
        // scope that has been cancelled — a ViewModel cleared, a screen left — expects its
        // children to unwind, and a child that catches the signal and returns a value instead
        // keeps running work nobody is waiting for.
        throw e
    } catch (e: Exception) {
        // Exception CLASS only, never the message: a transport error can echo the URL, and the
        // URL carries the publishable key's package context.
        RConfigLogger.e(TAG) { "config fetch failed: ${e::class.simpleName}" }
        report("configs_fetch_failed", mapOf("error" to (e::class.simpleName ?: "unknown")))
        ConfigFetchResult.Unavailable(e::class.simpleName ?: "unknown")
    }

    /**
     * Report impressions / dismissals / acks.
     *
     * Replaces the `get_device_impressions` RPC. The server dedupes on a client-supplied
     * `event_id`, so a retry of the same event is safe while a genuine second showing still
     * counts — which is why the caller must supply a stable id per event, not per config.
     */
    suspend fun recordEvents(deviceId: String, events: List<ConfigEvent>): Boolean = try {
        val body = buildEventBody(deviceId, events)
        val response: HttpResponse = httpClient.post("$baseUrl/v1-events") {
            identityHeaders()
            contentType(ContentType.Application.Json)
            setBody(body)
        }
        when {
            response.status.isSuccess() -> true

            // The server refuses a whole batch for one event it cannot parse, and a retry sends
            // the same bytes. Reported as sent so the queue drops it: kept, it would sit at the
            // head and block every later event on this device for good.
            response.errorCode() == MALFORMED_BATCH -> {
                RConfigLogger.w(TAG) { "dropped ${events.size} event(s) the server cannot parse" }
                true
            }

            else -> false
        }
    } catch (e: CancellationException) {
        // Rethrown, never reported. `catch (e: Exception)` below swallows cancellation, and two
        // things go wrong when it does.
        //
        // The visible one: the ViewModel wraps this in `withTimeoutOrNull`, so a slow network
        // cancels the call — and a swallowed cancellation turns that timeout into
        // `configs_fetch_failed error=CancellationException`, telemetry that names the mechanism
        // instead of the cause and sends you looking for a transport bug that does not exist.
        //
        // The one that matters more: swallowing cancellation breaks structured concurrency. A
        // scope that has been cancelled — a ViewModel cleared, a screen left — expects its
        // children to unwind, and a child that catches the signal and returns a value instead
        // keeps running work nobody is waiting for.
        throw e
    } catch (e: Exception) {
        RConfigLogger.e(TAG) { "event report failed: ${e::class.simpleName}" }
        report("events_post_failed", mapOf("error" to (e::class.simpleName ?: "unknown")))
        false
    }

    /**
     * Send one analytics batch for this install, under THIS service's device id when it has one —
     * the id rollouts bucket on — and [fallbackDeviceId] only otherwise. Two ids for one install
     * count it as two devices (seen on a real device: the ViewModel's own id beside ANDROID_ID).
     * False without any id: the server needs one to dedupe and count devices.
     */
    suspend fun sendEvents(events: List<ConfigEvent>, fallbackDeviceId: String? = null): Boolean =
        (deviceId ?: fallbackDeviceId)?.let { recordEvents(it, events) } ?: false

    internal val hasDeviceId: Boolean get() = deviceId != null

    /** Learned from the first envelope; see [com.mobilebytelabs.remoteconfig.model.RemoteConfigEnvelope.functionRegion]. */
    internal var functionRegion: String? = null

    /** Opens realtime sockets through the app's own client (its engine, proxies and timeouts). */
    internal fun realtimeConnector(): com.mobilebytelabs.remoteconfig.realtime.RealtimeConnector =
        com.mobilebytelabs.remoteconfig.realtime.ktorConnector(httpClient)

    private fun HttpRequestBuilder.identityHeaders() {
        header("X-RC-Key", publishableKey)
        header("X-RC-Package", packageName)
        header("X-RC-Platform", platform)
        header("X-RC-App-Version", appVersion)
        // Always sent. Without it every template's min_sdk_version check fails and the server
        // answers 403 sdk_version_missing rather than silently returning nothing.
        header("X-RC-SDK-Version", sdkVersion)
        certDigest?.let { header("X-RC-Cert", it) }
        if (certDigest != null) PlatformIdentity.signingDigestSha1?.let { header("X-RC-Cert-SHA1", it) }
        functionRegion?.let { header("x-region", it) }
        // Bucketing input for staged rollouts. Not an identifier the server stores against
        // the response — it only decides which side of a percentage this install falls on.
        deviceId?.let { header("X-RC-Device", it) }
        targetingHeaders(buildNumber, osVersion, locale, region, firstOpenMs, signals.snapshot())
            .forEach { (name, value) -> header(name, value) }
    }

    private suspend fun HttpResponse.errorCode(): String = try {
        json.parseToJsonElement(bodyAsText()).jsonObject["error"]?.jsonPrimitive?.content ?: "unknown"
    } catch (_: Exception) {
        "unknown"
    }

    private fun buildEventBody(deviceId: String, events: List<ConfigEvent>): String =
        json.encodeToString(EventBatch.serializer(), EventBatch(deviceId, events))

    private fun report(event: String, data: Map<String, Any?>) {
        RConfigLogger.i(TAG) { "$event ${data.entries.joinToString { "${it.key}=${it.value}" }}" }
    }

    private companion object {
        /** Used when the build did not stamp a version; still a real value so the header is never blank. */
        const val FALLBACK_SDK_VERSION = "5.0.0"
    }
}

/** The refusal for a batch the server cannot parse; a retry of it can never succeed. */
private const val MALFORMED_BATCH = "malformed_batch"
