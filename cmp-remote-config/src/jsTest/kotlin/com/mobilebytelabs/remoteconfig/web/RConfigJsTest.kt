package com.mobilebytelabs.remoteconfig.web

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals

class RConfigJsTest {
    @Test
    fun defaults_from_a_plain_js_object_are_typed_and_sourced() {
        val options: dynamic = js("({ defaults: { title: 'Hi', retries: 3, beta: true } })")
        val rc = RConfig("rck_test_x", "com.example.web", "1.0.0", options)
        assertEquals("Hi", rc.getString("title"))
        assertEquals(3.0, rc.getNumber("retries"))
        assertEquals(true, rc.getBoolean("beta"))
        assertEquals("DEFAULT", rc.getSource("title"))
        assertEquals("STATIC", rc.getSource("missing"))
        assertEquals("", rc.getString("missing"))
        assertContentEquals(arrayOf("beta", "retries", "title"), rc.keys())
        assertEquals("NO_FETCH_YET", rc.lastFetchStatus())
    }

    @Test
    fun options_are_optional() {
        val rc = RConfig("rck_test_x", "com.example.web", "1.0.0")
        assertEquals(0, rc.keys().size)
    }
}
