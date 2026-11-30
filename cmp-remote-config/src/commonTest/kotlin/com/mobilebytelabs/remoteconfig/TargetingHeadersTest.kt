package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.network.CustomSignals
import com.mobilebytelabs.remoteconfig.network.targetingHeaders
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.io.encoding.Base64
import kotlin.io.encoding.ExperimentalEncodingApi
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The SDK half of the 027 targeting contract. The server half is
 * `supabase/functions/v1-configs/audience_test.ts` (`parseTargeting`), which decodes exactly what
 * this encodes: base64url JSON, ≤ 1 KB, ≤ 20 keys.
 */
@OptIn(ExperimentalEncodingApi::class)
class TargetingHeadersTest {

    private fun decodeSignals(h: Map<String, String>): JsonObject = Json.parseToJsonElement(
        Base64.UrlSafe.withPadding(Base64.PaddingOption.ABSENT_OPTIONAL)
            .decode(h.getValue("X-RC-Signals")).decodeToString(),
    ).jsonObject

    @Test
    fun every_known_signal_becomes_a_header() {
        val h = targetingHeaders(
            buildNumber = "142",
            osVersion = "17.2",
            locale = "en-IN",
            region = "in",
            firstOpenMs = 1_780_000_000_000,
            signals = mapOf("tier" to "pro", "level" to 3),
        )
        assertEquals("142", h["X-RC-Build"])
        assertEquals("17.2", h["X-RC-OS-Version"])
        assertEquals("en-IN", h["X-RC-Locale"])
        assertEquals("IN", h["X-RC-Country"])
        assertEquals("1780000000000", h["X-RC-First-Open"])
        val s = decodeSignals(h)
        assertEquals("pro", s.getValue("tier").jsonPrimitive.content)
        assertEquals(3, s.getValue("level").jsonPrimitive.int)
    }

    @Test
    fun unknown_values_are_omitted_not_sent_blank() {
        val h = targetingHeaders(null, null, null, null, null, emptyMap())
        assertTrue(h.isEmpty(), "got $h")
    }

    @Test
    fun a_region_that_is_not_two_letters_is_dropped() {
        assertNull(targetingHeaders(null, null, null, "419", null, emptyMap())["X-RC-Country"])
    }

    @Test
    fun signals_are_capped_at_twenty_keys_deterministically() {
        val many = (0 until 30).associate { "k" + it.toString().padStart(2, '0') to it }
        val s = decodeSignals(targetingHeaders(null, null, null, null, null, many))
        assertEquals(20, s.size)
        // Sorted key order decides what survives, so the same input always sends the same header.
        assertTrue("k00" in s && "k19" in s && "k20" !in s)
    }

    @Test
    fun signals_are_capped_at_one_kilobyte() {
        val big = (0 until 10).associate { "key$it" to "x".repeat(200) }
        val raw = Base64.UrlSafe.withPadding(Base64.PaddingOption.ABSENT_OPTIONAL)
            .decode(targetingHeaders(null, null, null, null, null, big).getValue("X-RC-Signals")).decodeToString()
        assertTrue(raw.encodeToByteArray().size <= 1024, "signals header body was ${raw.length} bytes")
    }

    @Test
    fun custom_signals_null_removes_a_key() {
        val signals = CustomSignals()
        signals.set(mapOf("tier" to "pro", "beta" to true))
        signals.set(mapOf("beta" to null))
        assertEquals(mapOf<String, Any?>("tier" to "pro"), signals.snapshot())
        assertFalse("beta" in signals.snapshot())
    }
}
