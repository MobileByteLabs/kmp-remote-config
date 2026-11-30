package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.platform.osVersionFrom
import kotlinx.cinterop.ExperimentalForeignApi
import platform.Foundation.NSTemporaryDirectory
import platform.posix.fclose
import platform.posix.fopen
import platform.posix.fputs
import platform.posix.remove
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * The two appleMain helpers that avoid width-varying Foundation types (NSInteger/NSUInteger differ
 * on watchosArm64): reading a UTF-8 file through stdio, and parsing the OS version string.
 */
@OptIn(ExperimentalForeignApi::class)
class AppleIoTest {

    @Test
    fun reads_a_utf8_file_including_a_multibyte_character_across_the_read_boundary() {
        val path = NSTemporaryDirectory() + "rconfig-apple-io-test.json"
        // 4094 ASCII bytes then "é" (2 bytes) straddles the 4096-byte fgets buffer.
        val text = "{\"k\":\"" + "a".repeat(4094 - 6) + "é\"}\n{\"second\":\"line ✓\"}"
        val f = fopen(path, "w")!!
        fputs(text, f)
        fclose(f)
        try {
            assertEquals(text, readUtf8File(path))
        } finally {
            remove(path)
        }
        assertNull(readUtf8File(NSTemporaryDirectory() + "rconfig-does-not-exist.json"))
    }

    @Test
    fun parses_the_os_version_string() {
        assertEquals("17.2.1", osVersionFrom("Version 17.2.1 (Build 21C66)"))
        assertEquals("15.0", osVersionFrom("Version 15.0 (Build 24A335)"))
        assertNull(osVersionFrom("unknown"))
    }
}
