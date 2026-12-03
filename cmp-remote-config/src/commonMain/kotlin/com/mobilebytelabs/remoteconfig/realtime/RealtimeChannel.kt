package com.mobilebytelabs.remoteconfig.realtime

import com.mobilebytelabs.remoteconfig.log.RConfigLogger
import com.mobilebytelabs.remoteconfig.model.RealtimeInfo
import io.ktor.client.HttpClient
import io.ktor.client.plugins.websocket.WebSockets
import io.ktor.client.plugins.websocket.webSocket
import io.ktor.websocket.Frame
import io.ktor.websocket.readText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.ReceiveChannel
import kotlinx.coroutines.channels.produce
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import kotlin.random.Random

/**
 * One open WebSocket: [incoming] text frames, and a way to [send] one.
 * The seam that lets tests drive the protocol without a network.
 */
typealias RealtimeSession = suspend (incoming: ReceiveChannel<String>, send: suspend (String) -> Unit) -> Unit

/** Opens a socket to `url`, runs the session, returns (or throws) when the socket closes. */
typealias RealtimeConnector = suspend (url: String, session: RealtimeSession) -> Unit

/**
 * Listens on a public Supabase Realtime channel for "a version was published"
 * (rconfig-firebase-parity / 04) and reports `(version, changed_keys)` to [onUpdate].
 *
 * Speaks the Phoenix protocol Supabase Realtime uses: `phx_join` the topic, a `heartbeat` every
 * 25 s (the server drops a silent socket at 60 s), `broadcast` frames in. A refused or dropped
 * socket reconnects with full-jitter exponential backoff, 1 s growing to 60 s, so a fleet that lost
 * the server at once does not return at once. Best-effort by design: the caller keeps polling.
 */
class RealtimeChannel(
    private val scope: CoroutineScope,
    private val onUpdate: suspend (version: Int, changedKeys: Set<String>) -> Unit,
    private val connector: RealtimeConnector,
    private val random: Random = Random.Default,
) {
    private var job: Job? = null
    private var current: RealtimeInfo? = null

    /** True between a successful join and the socket closing. */
    var isConnected: Boolean = false
        private set

    /** Listen on [info]; a different topic replaces the current socket, the same one is a no-op. */
    fun connect(info: RealtimeInfo) {
        if (info == current && job?.isActive == true) return
        close()
        current = info
        job = scope.launch {
            var failures = 0
            while (isActive) {
                try {
                    connector("${info.url}?apikey=${info.apikey}&vsn=1.0.0") { incoming, send ->
                        session(info.topic, incoming, send) { failures = 0 }
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    RConfigLogger.w(TAG) { "realtime socket closed: ${e::class.simpleName}" }
                }
                isConnected = false
                delay(reconnectDelayMs(failures++, random))
            }
        }
    }

    fun close() {
        job?.cancel()
        job = null
        current = null
        isConnected = false
    }

    private suspend fun session(
        topic: String,
        incoming: ReceiveChannel<String>,
        send: suspend (String) -> Unit,
        onJoined: () -> Unit,
    ) = coroutineScope {
        send(
            frame("realtime:$topic", "phx_join", "1") {
                putJsonObject("config") {
                    putJsonObject("broadcast") {
                        put("self", false)
                        put("ack", false)
                    }
                    putJsonObject("presence") { put("key", "") }
                    put("private", false)
                }
            },
        )
        val heartbeat = launch {
            var ref = 2
            while (isActive) {
                delay(HEARTBEAT_MS)
                send(frame("phoenix", "heartbeat", (ref++).toString()) {})
            }
        }
        for (text in incoming) {
            val msg = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull() ?: continue
            when (msg["event"]?.jsonPrimitive?.content) {
                "phx_reply" -> if (msg["payload"]?.jsonObject?.get("status")?.jsonPrimitive?.content == "ok" &&
                    msg["topic"]?.jsonPrimitive?.content == "realtime:$topic"
                ) {
                    isConnected = true
                    onJoined()
                }

                "broadcast" -> {
                    val body = msg["payload"]?.jsonObject?.get("payload")?.jsonObject ?: continue
                    val version = runCatching { body["version"]!!.jsonPrimitive.int }.getOrNull() ?: continue
                    val keys = body["changed_keys"]?.jsonArray?.map { it.jsonPrimitive.content }?.toSet().orEmpty()
                    onUpdate(version, keys)
                }

                "phx_error", "phx_close" -> break
            }
        }
        heartbeat.cancel()
    }

    private fun frame(
        topic: String,
        event: String,
        ref: String,
        payload: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit,
    ) = buildJsonObject {
        put("topic", topic)
        put("event", event)
        putJsonObject("payload", payload)
        put("ref", ref)
    }.toString()

    private companion object {
        const val TAG = "RealtimeChannel"
        const val HEARTBEAT_MS = 25_000L
        val json = Json { ignoreUnknownKeys = true }
    }
}

/** Full jitter: uniform in [0, min(60 s, 1 s × 2^failures)]. */
internal fun reconnectDelayMs(failures: Int, random: Random): Long {
    val cap = minOf(60_000L, 1_000L shl failures.coerceAtMost(6))
    return random.nextLong(cap + 1)
}

/** Production wiring: a WebSockets-enabled copy of the app's client, sharing its engine. */
internal fun ktorConnector(httpClient: HttpClient): RealtimeConnector {
    val client = httpClient.config { install(WebSockets) }
    return { url, session ->
        client.webSocket(url) {
            val incoming = this@webSocket.incoming
            val texts = produce {
                for (f in incoming) if (f is Frame.Text) send(f.readText())
            }
            session(texts) { outgoing.send(Frame.Text(it)) }
        }
    }
}
