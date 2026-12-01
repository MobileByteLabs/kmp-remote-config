package com.mobilebytelabs.remoteconfig.server

import com.mobilebytelabs.remoteconfig.ValueSource
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ServerRemoteConfigTest {

    private val app = "0e5a7c1d-0000-4000-8000-000000000a01"
    private fun param(key: String, value: String, serverOnly: Boolean = false) =
        SnapshotParameter(key = key, type = "string", defaultValue = JsonPrimitive(value), serverOnly = serverOnly)
    private val experiment = SnapshotExperiment(
        id = "e1",
        trafficPercent = 100.0,
        variants = listOf(
            SnapshotVariant("v-a", weight = 5000.0, values = JsonObject(mapOf("greeting" to JsonPrimitive("Hi")))),
            SnapshotVariant("v-b", weight = 5000.0, values = JsonObject(mapOf("greeting" to JsonPrimitive("Yo")))),
        ),
    )

    private fun rc(vararg answers: Any?): ServerRemoteConfig {
        val noNetwork = HttpClient(MockEngine { error("no network in this test") })
        var calls = 0
        val defaults = mapOf("greeting" to "Hello", "limit" to 7)
        return ServerRemoteConfig(app, "rcp_test", noNetwork, defaults = defaults).apply {
            fetchSnapshot = {
                when (val a = answers[minOf(calls++, answers.size - 1)]) {
                    is Exception -> throw a
                    else -> a as ServerSnapshot?
                }
            }
        }
    }

    @Test
    fun evaluates_server_only_values_and_falls_back_to_defaults_by_type() = runTest {
        val params = listOf(param("llm_prompt", "terse", serverOnly = true), param("limit", "not a number"))
        val rc = rc(ServerSnapshot(version = 3, parameters = params))
        assertFailsWith<IllegalStateException> { rc.evaluate(ServerAudience()) }
        rc.init()
        val e = rc.evaluate(ServerAudience(platform = "web"))
        assertEquals(3, e.version)
        assertEquals("terse", e.getString("llm_prompt"))
        assertEquals(ValueSource.REMOTE, e.getValue("llm_prompt").source)
        // published "not a number" is the wrong type for getLong → your default
        assertEquals(7L, e.getLong("limit"))
        assertEquals(ValueSource.DEFAULT, e.getValue("greeting").source)
        assertEquals(ValueSource.STATIC, e.getValue("nope").source)
    }

    @Test
    fun a_failed_refresh_keeps_the_last_good_version_and_the_first_failure_throws() = runTest {
        val rc = rc(ServerSnapshot(version = 1, parameters = listOf(param("a", "x"))), IllegalStateException("offline"))
        val seen = mutableListOf<Int>()
        rc.onUpdate { seen += it }
        rc.init()
        rc.refresh()
        assertEquals("x", rc.evaluate(ServerAudience()).getString("a"))
        assertEquals(listOf(1), seen)
        assertFailsWith<IllegalStateException> { rc(IllegalStateException("down")).init() }
    }

    @Test
    fun experiments_apply_and_exposures_and_goals_are_reported_per_device_with_retry() = runTest {
        val rc = rc(
            ServerSnapshot(
                version = 1,
                parameters = listOf(param("greeting", "Hello")),
                experiments = listOf(experiment),
            ),
        )
        val sent = mutableListOf<Pair<String, List<JsonObject>>>()
        var fail = true
        rc.sendEvents = { d, events ->
            if (fail) {
                fail = false
                error("offline")
            }
            sent += d to events
        }
        rc.init()
        val e = rc.evaluate(ServerAudience(device = "user-1"))
        assertEquals("e1", e.experimentKeys.single().experimentId)
        assertTrue(e.getString("greeting") in setOf("Hi", "Yo"))
        assertTrue(rc.evaluate(ServerAudience()).experimentKeys.isEmpty()) // no device → not enrolled

        rc.reportExposure(e, "user-1")
        rc.track("user-1", "purchase", mapOf("plan" to "pro"))
        assertFailsWith<IllegalStateException> { rc.flush() }
        rc.flush() // the failed batch was kept
        val (device, events) = sent.single()
        assertEquals("user-1", device)
        assertEquals(listOf("param_exposure", "custom"), events.map { it["type"]!!.jsonPrimitive.content })
        assertEquals(e.experimentKeys.single().variantId, events[0]["variant_id"]!!.jsonPrimitive.content)
        assertEquals("pro", events[1]["params"]!!.jsonObject["plan"]!!.jsonPrimitive.content)
    }

    @Test
    fun flush_sends_devices_in_parallel_never_more_than_eight_calls_at_once() = runTest {
        val rc = rc(ServerSnapshot(version = 1, parameters = listOf(param("greeting", "Hello"))))
        var open = 0
        var peak = 0
        rc.sendEvents = { _, _ ->
            peak = maxOf(peak, ++open)
            kotlinx.coroutines.delay(5)
            open--
        }
        rc.init()
        repeat(40) { rc.track("user-$it", "tap") }
        rc.flush()
        assertEquals(8, peak)
    }

    @Test
    fun talks_to_v1_admin_with_the_token_app_and_environment_and_surfaces_refusals() = runTest {
        val bodies = mutableListOf<JsonObject>()
        val auths = mutableListOf<String?>()
        var reply = """{"data":{"version":9,"environment":"dev","parameters":[],"experiments":[],"allocations":{}}}"""
        val http = HttpClient(
            MockEngine { req ->
                auths += req.headers[HttpHeaders.Authorization]
                bodies += Json.parseToJsonElement((req.body as TextContent).text).jsonObject
                respond(reply, headers = headersOf(HttpHeaders.ContentType, "application/json"))
            },
        )
        val rc = ServerRemoteConfig(app, "rcp_abc", http, environment = "dev")
        rc.init()
        assertEquals(9, rc.evaluate(ServerAudience()).version)
        assertEquals("Bearer rcp_abc", auths.single())
        val args = bodies.single()["args"]!!.jsonObject
        assertEquals("get_published_snapshot", bodies.single()["op"]!!.jsonPrimitive.content)
        assertEquals(app, args["app_id"]!!.jsonPrimitive.content)
        assertEquals("dev", args["target_environment"]!!.jsonPrimitive.content)

        reply = """{"error":"this access token needs the 'events' permission. It has: read"}"""
        rc.track("d", "purchase")
        val err = assertFailsWith<IllegalStateException> { rc.flush() }
        assertTrue("events" in err.message!!)
        assertEquals("record_events", bodies.last()["op"]!!.jsonPrimitive.content)

        reply = """{"data":null}"""
        rc.refresh()
        assertNull(rc.evaluate(ServerAudience()).version)
    }
}
