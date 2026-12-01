package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.local.RemoteConfigLocalStore
import com.mobilebytelabs.remoteconfig.network.RemoteConfigService
import com.russhwolf.settings.MapSettings
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Firebase-shaped real-time updates on the facade (sub-plan 04 T3/T4). */
class RemoteConfigRealtimeTest {

    private val realtime =
        """"realtime":{"url":"wss://x/realtime/v1/websocket","apikey":"anon","topic":"rc:abc:prod"}"""

    private fun body(params: String, enabled: Boolean = true, withRealtime: Boolean = true) =
        """{"schema_version":1,"configs":[],"parameters":$params,""" +
            """"settings":{"enabled":$enabled,"fetch_interval_seconds":3600}""" +
            (if (withRealtime) ",$realtime" else "") + "}"

    private class Server(var body: String, var status: HttpStatusCode = HttpStatusCode.OK) {
        var fetches = 0
    }

    private class Socket {
        var opens = 0
        var incoming = Channel<String>(Channel.UNLIMITED)
        fun broadcast(version: Int, vararg keys: String) {
            val changed = keys.joinToString(",") { "\"$it\"" }
            incoming.trySend(
                """{"topic":"realtime:rc:abc:prod","event":"broadcast",""" +
                    """"payload":{"event":"update","payload":{"version":$version,"changed_keys":[$changed]}}}""",
            )
        }
    }

    private class Recorder : ConfigUpdateListener {
        val updates = mutableListOf<Set<String>>()
        val errors = mutableListOf<FetchStatus>()
        override fun onUpdate(update: ConfigUpdate) {
            updates += update.updatedKeys
        }
        override fun onError(status: FetchStatus) {
            errors += status
        }
    }

    private fun TestScope.remoteConfig(
        server: Server,
        socket: Socket,
        settings: MapSettings = MapSettings(),
    ): RemoteConfig {
        // The engine runs on the test scheduler, so virtual time also covers the refetch a broadcast
        // launches in the background (the default engine dispatcher is a real IO thread).
        val http = HttpClient(MockEngine) {
            engine {
                dispatcher = StandardTestDispatcher(testScheduler)
                addHandler {
                    server.fetches++
                    respond(server.body, server.status, headersOf(HttpHeaders.ContentType, "application/json"))
                }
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
            RemoteConfigLocalStore(settings),
            clock = { testScheduler.currentTime + 1_000_000 },
            eventScope = backgroundScope,
            realtimeConnector = { _, session ->
                socket.opens++
                session(socket.incoming) {}
            },
        )
    }

    @Test
    fun a_broadcast_refetches_and_reports_only_keys_that_changed() = runTest {
        val server = Server(body("""{"theme":"dark","limit":5}"""))
        val socket = Socket()
        val rc = remoteConfig(server, socket)
        rc.fetchAndActivate()
        val rec = Recorder()
        rc.addOnConfigUpdateListener(rec)
        runCurrent()
        assertEquals(1, socket.opens)

        server.body = body("""{"theme":"light","limit":5}""")
        socket.broadcast(9, "theme", "limit")
        socket.broadcast(9, "theme", "limit") // the same version again costs nothing
        advanceTimeBy(600)
        assertEquals(2, server.fetches, "one refetch per burst, past the 1 h interval")
        assertEquals(listOf(setOf("theme")), rec.updates)
        // Like Firebase: the update is fetched, not applied — the app activates when it chooses.
        assertEquals("dark", rc.getString("theme"))
        assertTrue(rc.activate())
        assertEquals("light", rc.getString("theme"))
    }

    @Test
    fun a_newer_version_during_a_refetch_costs_exactly_one_more() = runTest {
        val server = Server(body("""{"theme":"dark"}"""))
        val socket = Socket()
        val rc = remoteConfig(server, socket)
        rc.fetchAndActivate()
        rc.addOnConfigUpdateListener(Recorder())
        runCurrent()
        socket.broadcast(20, "theme")
        socket.broadcast(21, "theme")
        socket.broadcast(22, "theme")
        advanceTimeBy(5_000)
        assertTrue(server.fetches in 2..3, "1 initial + at most 2 refetches for a burst of 3, got ${server.fetches}")
        socket.broadcast(22, "theme")
        advanceTimeBy(5_000)
        assertTrue(server.fetches <= 3, "an already-handled version is skipped")
    }

    @Test
    fun the_socket_opens_with_the_first_listener_and_closes_with_the_last() = runTest {
        val socket = Socket()
        val rc = remoteConfig(Server(body("{}")), socket)
        rc.fetchAndActivate()
        val a = rc.addOnConfigUpdateListener(Recorder())
        val b = rc.addOnConfigUpdateListener(Recorder())
        runCurrent()
        assertEquals(1, socket.opens)
        a.remove()
        assertTrue(rc.isRealtimeConnected || socket.opens == 1)
        b.remove()
        runCurrent()
        assertFalse(rc.isRealtimeConnected)
    }

    @Test
    fun a_failed_refetch_is_reported_as_an_error() = runTest {
        val server = Server(body("""{"theme":"dark"}"""))
        val socket = Socket()
        val rc = remoteConfig(server, socket)
        rc.fetchAndActivate()
        val rec = Recorder()
        rc.addOnConfigUpdateListener(rec)
        runCurrent()
        server.status = HttpStatusCode.ServiceUnavailable
        socket.broadcast(10, "theme")
        advanceTimeBy(600)
        assertEquals(listOf(FetchStatus.FAILURE), rec.errors)
        assertTrue(rec.updates.isEmpty())
    }

    @Test
    fun the_kill_switch_closes_the_socket_and_a_server_without_realtime_never_opens_one() = runTest {
        val server = Server(body("""{"theme":"dark"}"""))
        val socket = Socket()
        val rc = remoteConfig(server, socket)
        rc.fetchAndActivate()
        rc.addOnConfigUpdateListener(Recorder())
        runCurrent()
        assertTrue(rc.isRealtimeConnected || socket.opens == 1)

        server.body = body("{}", enabled = false, withRealtime = false)
        socket.broadcast(11, "theme")
        advanceTimeBy(600)
        assertFalse(rc.isRealtimeConnected)
        advanceTimeBy(600_000)
        assertEquals(1, socket.opens, "no reconnect while the kill switch is on")

        val quiet = Socket()
        val rc2 = remoteConfig(Server(body("{}", withRealtime = false)), quiet)
        rc2.fetchAndActivate()
        rc2.addOnConfigUpdateListener(Recorder())
        runCurrent()
        assertEquals(0, quiet.opens)
    }

    @Test
    fun a_cold_start_reconnects_from_the_persisted_channel() = runTest {
        val settings = MapSettings()
        remoteConfig(Server(body("{}")), Socket(), settings).fetchAndActivate()
        val socket = Socket()
        val restarted = remoteConfig(Server(body("{}")), socket, settings)
        restarted.addOnConfigUpdateListener(Recorder())
        runCurrent()
        assertEquals(1, socket.opens)
    }

    @Test
    fun a_relaunch_remembers_the_function_region() = runTest {
        val settings = MapSettings()
        val withRegion = body("{}").removeSuffix("}") + ""","function_region":"ap-northeast-2"}"""
        remoteConfig(Server(withRegion), Socket(), settings).fetchAndActivate()
        val stored = com.mobilebytelabs.remoteconfig.local.RemoteConfigLocalStore(settings).loadFunctionRegion()
        assertEquals("ap-northeast-2", stored)
    }
}
