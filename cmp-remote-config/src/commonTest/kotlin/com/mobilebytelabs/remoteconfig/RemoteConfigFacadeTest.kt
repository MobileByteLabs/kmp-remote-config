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
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The Firebase-shaped facade (parity sub-plan 03): fetch is separate from activate, every value
 * reports its source, and what was activated survives a restart.
 */
class RemoteConfigFacadeTest {

    private fun body(
        params: String,
        settings: String = """{"enabled":true,"fetch_interval_seconds":60}""",
        groups: String = "{}",
    ) = """{"schema_version":1,"configs":[],"parameters":$params,"settings":$settings,"parameter_groups":$groups}"""

    private class Server(
        var status: HttpStatusCode = HttpStatusCode.OK,
        var body: String = "",
        var fail: Boolean = false,
    ) {
        var calls = 0
    }

    private fun remoteConfig(
        server: Server,
        settings: MapSettings = MapSettings(),
        clock: () -> Long = { 1_000_000L },
        defaults: kotlinx.serialization.json.JsonObject = remoteConfigDefaults {
            string("theme", "light")
            long("max_upload", 5)
            boolean("only_default", true)
        },
    ): RemoteConfig {
        val engine = MockEngine {
            server.calls++
            if (server.fail) throw IllegalStateException("offline")
            respond(server.body, server.status, headersOf(HttpHeaders.ContentType, "application/json"))
        }
        val service = RemoteConfigService(
            baseUrl = "https://example.test",
            publishableKey = "rck_test_x",
            packageName = "a.b",
            platform = "android",
            appVersion = "1.0.0",
            httpClient = HttpClient(engine),
        )
        return RemoteConfig(service, RemoteConfigLocalStore(settings), defaults, clock)
    }

    @Test
    fun fetched_values_are_invisible_until_activate() = runTest {
        val server = Server(body = body("""{"theme":"dark"}"""))
        val rc = remoteConfig(server)
        assertEquals(FetchStatus.SUCCESS, rc.fetch())
        assertEquals("light", rc.getValue("theme").asString())
        assertEquals(ValueSource.DEFAULT, rc.getValue("theme").source)
        assertTrue(rc.activate())
        assertEquals("dark", rc.getValue("theme").asString())
        assertEquals(ValueSource.REMOTE, rc.getValue("theme").source)
        assertFalse(rc.activate(), "activating the same values twice reports no change")
    }

    @Test
    fun source_is_static_when_no_value_exists_anywhere() = runTest {
        val rc = remoteConfig(Server(body = body("{}")))
        val v = rc.getValue("nope")
        assertEquals(ValueSource.STATIC, v.source)
        assertEquals("", v.asString())
        assertEquals(0L, v.asLong())
        assertFalse(v.asBoolean())
    }

    @Test
    fun wrong_type_falls_through_to_the_default() = runTest {
        val rc = remoteConfig(Server(body = body("""{"max_upload":"lots"}""")))
        rc.fetchAndActivate()
        // The typed getter skips the server's string and lands on the app's long default.
        assertEquals(5L, rc.getLong("max_upload"))
    }

    @Test
    fun activated_values_and_fetch_status_survive_a_restart() = runTest {
        val disk = MapSettings()
        val first = remoteConfig(Server(body = body("""{"theme":"dark"}""")), disk, clock = { 42_000L })
        assertTrue(first.fetchAndActivate())
        val second = remoteConfig(Server(fail = true), disk)
        assertEquals("dark", second.getValue("theme").asString())
        assertEquals(ValueSource.REMOTE, second.getValue("theme").source)
        assertEquals(FetchStatus.SUCCESS, second.lastFetchStatus)
        assertEquals(42_000L, second.lastFetchTimeMs)
    }

    @Test
    fun a_failed_fetch_keeps_the_active_values_and_records_failure() = runTest {
        val server = Server(body = body("""{"theme":"dark"}"""))
        var now = 1_000_000L
        val rc = remoteConfig(server, clock = { now })
        rc.fetchAndActivate()
        server.fail = true
        now += 120_000
        assertEquals(FetchStatus.FAILURE, rc.fetch())
        assertEquals(FetchStatus.FAILURE, rc.lastFetchStatus)
        assertEquals("dark", rc.getString("theme"))
    }

    @Test
    fun a_rejected_fetch_is_a_failure() = runTest {
        val rc = remoteConfig(Server(status = HttpStatusCode.Forbidden, body = """{"error":"key_invalid"}"""))
        assertEquals(FetchStatus.FAILURE, rc.fetch())
    }

    @Test
    fun fetches_inside_the_interval_are_throttled_without_a_request() = runTest {
        val server = Server(body = body("""{"theme":"dark"}"""))
        var now = 1_000_000L
        val rc = remoteConfig(server, clock = { now })
        rc.fetch()
        now += 10_000 // under the server's 60 s interval
        assertEquals(FetchStatus.THROTTLED, rc.fetch())
        assertEquals(1, server.calls)
        assertEquals(1_000_000L, rc.lastFetchTimeMs, "a throttled call did not reach the network, so the time stays")
    }

    @Test
    fun a_minimum_interval_override_shortens_the_wait_but_never_below_the_floor() = runTest {
        val server =
            Server(body = body("""{"theme":"dark"}""", settings = """{"enabled":true,"fetch_interval_seconds":3600}"""))
        var now = 1_000_000L
        val rc = remoteConfig(server, clock = { now })
        rc.fetch()
        now += 30_000
        assertEquals(FetchStatus.THROTTLED, rc.fetch(minimumIntervalSeconds = 0), "the 60 s floor still applies")
        now += 40_000 // 70 s since the last fetch: inside the server's hour, past a 60 s override
        assertEquals(FetchStatus.THROTTLED, rc.fetch())
        assertEquals(FetchStatus.SUCCESS, rc.fetch(minimumIntervalSeconds = 60))
        assertEquals(2, server.calls)
    }

    @Test
    fun served_settings_are_exposed_after_a_fetch() = runTest {
        val server = Server(body = body("{}", settings = """{"enabled":true,"fetch_interval_seconds":900}"""))
        val rc = remoteConfig(server)
        assertEquals(3600, rc.settings.fetchIntervalSeconds, "defaults before the first fetch")
        rc.fetch()
        assertEquals(900, rc.settings.fetchIntervalSeconds)
    }

    @Test
    fun the_kill_switch_stops_fetching_even_after_a_restart() = runTest {
        val disk = MapSettings()
        val server = Server(body = body("{}", settings = """{"enabled":false}"""))
        val rc = remoteConfig(server, disk)
        rc.fetchAndActivate()
        val restarted = remoteConfig(server, disk)
        assertEquals(FetchStatus.DISABLED, restarted.fetch())
        assertEquals(1, server.calls)
    }

    // Found while proving 04 G-04e: a disabled install never reached the network again, so an
    // operator who turned the SDK back on could not reach it — the kill switch was permanent.
    @Test
    fun a_disabled_install_checks_in_at_the_interval_and_recovers_when_re_enabled() = runTest {
        var now = 1_000_000L
        val server = Server(body = body("{}", settings = """{"enabled":false,"fetch_interval_seconds":3600}"""))
        val rc = remoteConfig(server, clock = { now })
        assertEquals(FetchStatus.DISABLED, rc.fetch())
        assertEquals(1, server.calls)
        now += 60_000
        assertEquals(FetchStatus.DISABLED, rc.fetch(), "inside the interval: no request")
        assertEquals(1, server.calls)
        now += 3_600_000
        assertEquals(FetchStatus.DISABLED, rc.fetch(), "still off on the server")
        assertEquals(2, server.calls)
        server.body = body("""{"theme":"dark"}""")
        now += 3_600_000
        assertEquals(FetchStatus.SUCCESS, rc.fetch())
        assertTrue(rc.activate())
        assertEquals("dark", rc.getString("theme"))
    }

    @Test
    fun getAll_by_group_returns_only_that_group() = runTest {
        val rc =
            remoteConfig(Server(body = body("""{"theme":"dark","max_upload":9}""", groups = """{"ui":["theme"]}""")))
        rc.fetchAndActivate()
        assertEquals(setOf("theme"), rc.getAll("ui").keys)
        assertTrue(rc.getAll().keys.containsAll(setOf("theme", "max_upload", "only_default")))
    }

    @Test
    fun defaults_load_from_a_flat_json_file() {
        val d = remoteConfigDefaultsFromJson("""{"theme":"light","max_upload":5,"beta":false,"layout":{"cols":2}}""")
        assertEquals(4, d.size)
        assertTrue(remoteConfigDefaultsFromJson("[1,2]").isEmpty(), "a non-object root is ignored, never thrown")
        assertTrue(remoteConfigDefaultsFromJson("not json").isEmpty())
        assertNull(RemoteConfigValue(ValueSource.STATIC, null).asJson())
    }
}
