package com.mobilebytelabs.remoteconfig.server

import com.mobilebytelabs.remoteconfig.RCONFIG_DEFAULT_BASE_URL
import com.mobilebytelabs.remoteconfig.RemoteConfigValue
import com.mobilebytelabs.remoteconfig.ValueSource
import io.ktor.client.HttpClient
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.contentType
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlin.time.Clock
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds
import kotlin.time.ExperimentalTime
import kotlin.uuid.ExperimentalUuidApi
import kotlin.uuid.Uuid

/** One published version as `get_published_snapshot` returns it (048). */
@Serializable
data class ServerSnapshot(
    val version: Int,
    val environment: String = "prod",
    val parameters: List<SnapshotParameter> = emptyList(),
    val experiments: List<SnapshotExperiment> = emptyList(),
    /** Live bandit weights, variant id → weight. */
    val allocations: Map<String, Double> = emptyMap(),
    @SerialName("published_at") val publishedAt: String? = null,
)

/** What one audience receives from one published version. */
class ServerEvaluation internal constructor(
    /** The published version evaluated; null before the first publish. */
    val version: Int?,
    /** Every published value for this audience, experiments applied. Server-only ones included. */
    val parameters: Map<String, JsonElement>,
    /** Which keys came from which experiment variant — pass this to [ServerRemoteConfig.reportExposure]. */
    val experimentKeys: List<ExperimentKey>,
    private val defaults: Map<String, JsonElement>,
) {
    /** The published value, else your default, else nothing — with where it came from. */
    fun getValue(key: String): RemoteConfigValue = value(key) { true }

    // A published value of the wrong type falls back to the default, as on devices.
    fun getString(key: String): String = value(key) { it is JsonPrimitive && it.isString }.asString()
    fun getBoolean(key: String): Boolean =
        value(key) { it is JsonPrimitive && !it.isString && it.booleanOrNull != null }.asBoolean()
    fun getLong(key: String): Long = value(key) {
        it is JsonPrimitive && !it.isString && it !is JsonNull &&
            it.booleanOrNull == null
    }.asDouble().toLong()
    fun getDouble(key: String): Double = value(key) {
        it is JsonPrimitive && !it.isString && it !is JsonNull &&
            it.booleanOrNull == null
    }.asDouble()
    fun getJson(key: String): JsonObject? = value(key) { it is JsonObject }.asJson()

    private fun value(key: String, fits: (JsonElement) -> Boolean): RemoteConfigValue {
        parameters[key]?.takeIf(fits)?.let { return RemoteConfigValue(ValueSource.REMOTE, it) }
        defaults[key]?.let { return RemoteConfigValue(ValueSource.DEFAULT, it) }
        return RemoteConfigValue(ValueSource.STATIC, null)
    }
}

/**
 * Remote config for a JVM / Kotlin backend — the twin of the Node `@mobilebytelabs/rconfig-server`.
 * It loads the PUBLISHED version through `v1-admin`, keeps it fresh, and evaluates every request
 * locally with [ServerEvaluator] (held to the same truth tables as the TypeScript and SQL), so a
 * backend gets server-only parameters (048) and the same experiment variant a device gets.
 *
 * ```kotlin
 * val rc = ServerRemoteConfig(appId = "8afa967b-…", token = System.getenv("RCONFIG_TOKEN"), httpClient = HttpClient(CIO))
 * rc.init()                         // throws if the first load fails
 * rc.start(applicationScope)        // background refresh + event flush
 * val config = rc.evaluate(ServerAudience(platform = "web", device = userId, signals = mapOf("tier" to JsonPrimitive("pro"))))
 * config.getString("llm_prompt")
 * rc.reportExposure(config, userId) // when an experiment value is used
 * rc.track(userId, "purchase")      // goal events convert the device
 * ```
 *
 * [token] is an `rcp_` access token: `read` to evaluate, plus `events` to report. Server-side only.
 */
@OptIn(ExperimentalTime::class, ExperimentalUuidApi::class)
class ServerRemoteConfig(
    private val appId: String,
    private val token: String,
    private val httpClient: HttpClient,
    private val environment: String = "prod",
    defaults: Map<String, Any> = emptyMap(),
    private val baseUrl: String = RCONFIG_DEFAULT_BASE_URL,
) {
    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }
    private val defaults: Map<String, JsonElement> = defaults.mapValues { (_, v) ->
        when (v) {
            is JsonElement -> v
            is String -> JsonPrimitive(v)
            is Number -> JsonPrimitive(v)
            is Boolean -> JsonPrimitive(v)
            else -> error("rconfig-server: a default must be a String, Number, Boolean or JsonElement")
        }
    }

    /** Where snapshots come from and where events go. Replaced in tests. */
    internal var fetchSnapshot: suspend () -> ServerSnapshot? = {
        adminCall(
            "get_published_snapshot",
            buildJsonObject {
            },
        ) ?.let { if (it is JsonNull) null else json.decodeFromJsonElement(ServerSnapshot.serializer(), it) }
    }
    internal var sendEvents: suspend (String, List<JsonObject>) -> Unit = { device, events ->
        adminCall(
            "record_events",
            buildJsonObject {
                put("device_id", device)
                put("events", buildJsonArray { events.forEach { add(it) } })
            },
        )
    }

    private var loaded = false
    private var current: ServerSnapshot? = null
    private val listeners = mutableListOf<(Int) -> Unit>()
    private val queueLock = Mutex()
    private val queue = LinkedHashMap<String, MutableList<JsonObject>>()

    /** Load the first snapshot. Throws if it fails — fail the boot, not a request. */
    suspend fun init() = refresh()

    /** Reload the published version. A failure after the first load keeps the last good snapshot. */
    suspend fun refresh() {
        val next = try {
            fetchSnapshot()
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            if (!loaded) throw e
            return
        }
        val changed = !loaded || next?.version != current?.version
        current = next
        loaded = true
        if (changed && next != null) listeners.forEach { it(next.version) }
    }

    /** Called with the version whenever a new one is loaded (including the first). */
    fun onUpdate(listener: (Int) -> Unit) {
        listeners += listener
    }

    /** Refresh every [refreshEvery] and send queued events every [flushEvery], until [scope] ends. */
    fun start(scope: CoroutineScope, refreshEvery: Duration = 60.seconds, flushEvery: Duration = 10.seconds): Job =
        scope.launch {
            launch {
                while (isActive) {
                    delay(refreshEvery)
                    runCatching { refresh() }
                }
            }
            launch {
                while (isActive) {
                    delay(flushEvery)
                    runCatching { flush() }
                }
            }
        }

    /** Values this audience receives right now — overrides, then running experiments. No network. */
    fun evaluate(audience: ServerAudience): ServerEvaluation {
        check(loaded) { "rconfig-server: call init() before evaluate()" }
        val snap = current ?: return ServerEvaluation(null, emptyMap(), emptyList(), defaults)
        val now = Clock.System.now().toEpochMilliseconds()
        val resolved = ServerEvaluator.resolve(appId, snap.parameters, audience, now)
        val byExperiment = snap.experiments.associate { e ->
            e.id to e.variants.mapNotNull { v -> snap.allocations[v.id]?.let { v.id to it } }.toMap()
        }.filterValues { it.isNotEmpty() }
        val (values, keys) = ServerEvaluator.applyExperiments(resolved, snap.experiments, audience, byExperiment, now)
        return ServerEvaluation(snap.version, values, keys, defaults)
    }

    /** Report that [deviceId] was served the experiment values in [evaluation] — one exposure per experiment. */
    suspend fun reportExposure(evaluation: ServerEvaluation, deviceId: String) {
        for (k in evaluation.experimentKeys) {
            enqueue(
                deviceId,
                buildJsonObject {
                    put("event_id", Uuid.random().toString())
                    put("type", "param_exposure")
                    put("param_key", k.keys.first())
                    put("experiment_id", k.experimentId)
                    put("variant_id", k.variantId)
                    put("at", Clock.System.now().toString())
                },
            )
        }
    }

    /** Report a goal event; it converts [deviceId] in every running experiment whose goal it is. */
    suspend fun track(deviceId: String, name: String, params: Map<String, Any> = emptyMap()) {
        enqueue(
            deviceId,
            buildJsonObject {
                put("event_id", Uuid.random().toString())
                put("type", "custom")
                put("name", name)
                put(
                    "params",
                    buildJsonObject {
                        params.forEach { (k, v) ->
                            when (v) {
                                is String -> put(k, v)
                                is Number -> put(k, v)
                                is Boolean -> put(k, v)
                            }
                        }
                    },
                )
                put("at", Clock.System.now().toString())
            },
        )
    }

    /**
     * Send everything queued, at most 100 events a call and 8 calls at a time (record_events takes
     * one device per call). A failed send stays queued for the next flush.
     */
    suspend fun flush() {
        val batches = queueLock.withLock { queue.entries.map { it.key to it.value.toList() }.also { queue.clear() } }
        val gate = Semaphore(8)
        val failures = coroutineScope {
            batches.flatMap { (device, events) -> events.chunked(100).map { device to it } }.map { (device, chunk) ->
                async {
                    try {
                        gate.withPermit { sendEvents(device, chunk) }
                        null
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        // ponytail: unbounded retry queue; cap it if a long outage ever matters.
                        queueLock.withLock { queue.getOrPut(device) { mutableListOf() }.addAll(chunk) }
                        e
                    }
                }
            }.awaitAll()
        }
        failures.firstNotNullOfOrNull { it }?.let { throw it }
    }

    private suspend fun enqueue(device: String, event: JsonObject) =
        queueLock.withLock { queue.getOrPut(device) { mutableListOf() } += event }

    private suspend fun adminCall(op: String, args: JsonObject): JsonElement? {
        val body = buildJsonObject {
            put("op", op)
            put(
                "args",
                JsonObject(
                    args + mapOf("app_id" to JsonPrimitive(appId), "target_environment" to JsonPrimitive(environment)),
                ),
            )
        }
        val text = httpClient.post("$baseUrl/v1-admin") {
            header("Authorization", "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(body.toString())
        }.bodyAsText()
        val reply = json.parseToJsonElement(text).jsonObject
        (reply["error"] as? JsonPrimitive)?.contentOrNull?.let { throw IllegalStateException("rconfig-server: $it") }
        return reply["data"]
    }
}
