package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.local.RemoteConfigLocalStore
import com.mobilebytelabs.remoteconfig.network.RemoteConfigService
import com.russhwolf.settings.MapSettings
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The facade reports fetch / activate / custom events, and honours the kill switch (sub-plan 06). */
class RemoteConfigAnalyticsTest {

    private class Plane(var configBody: String) {
        /** Every event the SDK posted, as "type[:status|:name]". */
        val sent = mutableListOf<String>()
    }

    private fun body(enabled: Boolean = true, params: String = """{"theme":"dark"}""") =
        """{"schema_version":1,"configs":[],"parameters":$params,"settings":{"enabled":$enabled,"fetch_interval_seconds":60},"parameter_groups":{}}"""

    private fun TestScope.remoteConfig(
        plane: Plane,
        deviceId: String? = "d1",
        clock: () -> Long = {
            1_000_000L
        },
    ): RemoteConfig {
        val engine = MockEngine { req ->
            if (req.url.encodedPath.endsWith("v1-events")) {
                val batch = Json.parseToJsonElement((req.body as TextContent).text).jsonObject
                batch["events"]!!.jsonArray.forEach { e ->
                    val o = e.jsonObject
                    val type = o["type"]!!.jsonPrimitive.content
                    val tag = o["status"]?.jsonPrimitive?.content ?: o["name"]?.jsonPrimitive?.content
                    plane.sent += if (tag != null) "$type:$tag" else type
                }
                respond(
                    """{"accepted":1}""",
                    HttpStatusCode.Accepted,
                    headersOf(HttpHeaders.ContentType, "application/json"),
                )
            } else {
                respond(plane.configBody, HttpStatusCode.OK, headersOf(HttpHeaders.ContentType, "application/json"))
            }
        }
        val service = RemoteConfigService(
            baseUrl = "https://example.test",
            publishableKey = "rck_test_x",
            packageName = "a.b",
            platform = "android",
            appVersion = "1.0.0",
            httpClient = HttpClient(engine),
            deviceId = deviceId,
        )
        return RemoteConfig(service, RemoteConfigLocalStore(MapSettings()), clock = clock, eventScope = backgroundScope)
    }

    @Test
    fun fetch_activate_and_custom_events_are_reported() = runTest {
        val plane = Plane(body())
        val rc = remoteConfig(plane)
        rc.fetchAndActivate()
        rc.logEvent("checkout_started", mapOf("cart" to 3, "vip" to true))
        rc.flushEvents()
        assertEquals(listOf("fetch:success", "activate", "custom:checkout_started"), plane.sent)
    }

    @Test
    fun an_invalid_custom_event_is_dropped_not_sent() = runTest {
        val plane = Plane(body())
        val rc = remoteConfig(plane)
        rc.logEvent("Checkout Started")
        rc.logEvent("ok", mapOf("Bad Key" to 1))
        rc.logEvent("ok", mapOf("nested" to listOf(1)))
        rc.logEvent("ok", (1..11).associate { "p$it" to it })
        rc.flushEvents()
        assertEquals(emptyList(), plane.sent)
    }

    @Test
    fun the_kill_switch_sends_one_event_then_nothing() = runTest {
        var now = 1_000_000L
        val plane = Plane(body())
        val rc = remoteConfig(plane, clock = { now })
        rc.fetch()
        plane.configBody = body(enabled = false)
        now += 120_000
        rc.fetch()
        rc.logEvent("after_kill")
        now += 120_000
        assertEquals(FetchStatus.DISABLED, rc.fetch())
        rc.flushEvents()
        // The fetch that learns of the kill switch returns DISABLED and is reported only as kill_switch.
        assertEquals(listOf("fetch:success", "kill_switch"), plane.sent)
    }

    @Test
    fun reading_an_experiment_key_reports_one_exposure_per_activation() = runTest {
        val withExperiment = body().removeSuffix("}") +
            ""","experiment_keys":[{"experiment_id":"e1","variant_id":"v2","keys":["theme"]}]}"""
        var now = 1_000_000L
        val plane = Plane(withExperiment)
        val rc = remoteConfig(plane, clock = { now })
        rc.fetchAndActivate()
        rc.getValue("theme")
        rc.getValue("theme")
        rc.getString("theme")
        rc.getValue("not_in_experiment")
        rc.flushEvents()
        assertEquals(1, plane.sent.count { it == "param_exposure" }, "deduped within one activation: ${plane.sent}")
        plane.configBody = withExperiment.replace("\"dark\"", "\"light\"")
        now += 120_000
        rc.fetchAndActivate()
        rc.getValue("theme")
        rc.flushEvents()
        assertEquals(2, plane.sent.count { it == "param_exposure" }, "a new activation exposes again")
    }

    @Test
    fun nothing_is_collected_without_a_device_id() = runTest {
        val plane = Plane(body())
        val rc = remoteConfig(plane, deviceId = null)
        rc.fetchAndActivate()
        rc.logEvent("x")
        rc.flushEvents()
        assertTrue(plane.sent.isEmpty())
    }
}

/** One install is one device: every event uses the service's id when it has one (found on device, 06 G-06e). */
class EventDeviceIdTest {
    private suspend fun sentDeviceId(serviceId: String?, fallback: String?): String? {
        var seen: String? = null
        val engine = MockEngine { req ->
            seen =
                Json.parseToJsonElement((req.body as TextContent).text).jsonObject["device_id"]?.jsonPrimitive?.content
            respond("{}", HttpStatusCode.Accepted, headersOf(HttpHeaders.ContentType, "application/json"))
        }
        val service = RemoteConfigService(
            baseUrl = "https://example.test",
            publishableKey = "rck_test_x",
            packageName = "a.b",
            platform = "android",
            appVersion = "1.0.0",
            httpClient = HttpClient(engine),
            deviceId = serviceId,
        )
        service.sendEvents(
            listOf(com.mobilebytelabs.remoteconfig.network.ConfigEvent("e", "activate", "2026-11-28T00:00:00Z")),
            fallback,
        )
        return seen
    }

    @Test
    fun the_service_id_wins_over_the_callers() = runTest {
        assertEquals("svc", sentDeviceId("svc", "provider"))
        assertEquals("provider", sentDeviceId(null, "provider"))
        assertEquals(null, sentDeviceId(null, null))
    }
}
