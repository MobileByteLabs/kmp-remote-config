package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.local.RemoteConfigLocalStore
import com.mobilebytelabs.remoteconfig.network.RemoteConfigService
import com.russhwolf.settings.MapSettings
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.headersOf
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals

/** The Flow / suspend surface: value flows, [updates] and [start]. */
class RemoteConfigFlowsTest {

    private var body = params("""{"title":"live"}""")
    private val socket = Channel<String>(Channel.UNLIMITED)
    private var opens = 0

    private fun params(p: String) = """{"schema_version":1,"configs":[],"parameters":$p,""" +
        """"settings":{"enabled":true,"fetch_interval_seconds":3600},""" +
        """"realtime":{"url":"wss://x/realtime/v1/websocket","apikey":"anon","topic":"rc:abc:prod"}}"""

    private fun broadcast(version: Int) = socket.trySend(
        """{"topic":"realtime:rc:abc:prod","event":"broadcast",""" +
            """"payload":{"event":"update","payload":{"version":$version,"changed_keys":["title"]}}}""",
    )

    private fun TestScope.remoteConfig(): RemoteConfig {
        val http = HttpClient(MockEngine) {
            engine {
                dispatcher = StandardTestDispatcher(testScheduler)
                addHandler { respond(body, headers = headersOf(HttpHeaders.ContentType, "application/json")) }
            }
        }
        val service = RemoteConfigService(
            baseUrl = "https://example.test",
            publishableKey = "rck_test_x",
            packageName = "a.b",
            platform = "android",
            appVersion = "1.0.0",
            httpClient = http,
        )
        return RemoteConfig(
            service,
            RemoteConfigLocalStore(MapSettings()),
            JsonObject(mapOf("title" to JsonPrimitive("default"))),
            clock = { testScheduler.currentTime + 1_000_000 },
            eventScope = backgroundScope,
            realtimeConnector = { _, session ->
                opens++
                session(socket) {}
            },
        )
    }

    @Test
    fun a_value_flow_starts_at_the_default_and_follows_activations() = runTest {
        val rc = remoteConfig()
        val seen = mutableListOf<String>()
        rc.stringFlow("title").onEach { seen += it }.launchIn(backgroundScope)
        runCurrent()
        rc.fetchAndActivate()
        runCurrent()
        assertEquals(listOf("default", "live"), seen)
    }

    @Test
    fun start_fetches_then_applies_realtime_updates_without_a_listener_in_app_code() = runTest {
        val rc = remoteConfig()
        val job = rc.start(backgroundScope)
        runCurrent()
        assertEquals("live", rc.getString("title"))
        assertEquals(1, opens)

        body = params("""{"title":"pushed"}""")
        broadcast(2)
        runCurrent()
        assertEquals("pushed", rc.getString("title"))
        job.cancel()
    }

    @Test
    fun initialize_creates_one_instance_and_later_calls_return_it() {
        RemoteConfig.resetForTesting()
        val http = HttpClient(MockEngine { respond(body) })
        // In-memory settings: a host test has no Android Context for the default per-app store.
        val first = RemoteConfig.initialize(RConfigOptions("rck_test_a", "a.b", "1.0.0"), http, MapSettings())
        val second = RemoteConfig.initialize(RConfigOptions("rck_test_other", "x.y", "9.9.9"), http, MapSettings())
        kotlin.test.assertSame(first, second)
        kotlin.test.assertSame(first, RemoteConfig.instance)
        kotlin.test.assertSame(first, RemoteConfig.core.remoteConfig)
        RemoteConfig.resetForTesting()
        kotlin.test.assertFalse(RemoteConfig.isInitialized)
    }
}
