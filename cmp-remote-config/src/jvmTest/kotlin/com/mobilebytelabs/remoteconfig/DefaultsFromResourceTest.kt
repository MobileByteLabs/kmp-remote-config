package com.mobilebytelabs.remoteconfig

import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class DefaultsFromResourceTest {
    @Test
    fun reads_a_classpath_defaults_file() {
        val d = defaultsFromResource("rc_defaults_test.json")
        assertEquals("light", d.getValue("theme").jsonPrimitive.content)
        assertEquals(5L, d.getValue("max_upload").jsonPrimitive.content.toLong())
    }

    @Test
    fun a_missing_file_is_empty_not_an_error() {
        assertTrue(defaultsFromResource("does_not_exist.json").isEmpty())
    }
}
