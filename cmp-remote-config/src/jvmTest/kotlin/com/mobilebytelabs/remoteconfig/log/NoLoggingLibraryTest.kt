package com.mobilebytelabs.remoteconfig.log

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/**
 * 5.0.3 crashed apps on kermit 2.1.0 because the SDK was compiled against kermit 2.0.5
 * (`NoSuchMethodError: Logger$Companion.e$default`). The fix was to stop depending on a logging
 * library, and this fails the build if one comes back onto the SDK's own classpath.
 */
class NoLoggingLibraryTest {
    @Test
    fun the_sdk_does_not_put_kermit_on_the_classpath() {
        assertFailsWith<ClassNotFoundException> { Class.forName("co.touchlab.kermit.Logger") }
    }

    @Test
    fun every_level_logs_without_a_logging_library() {
        var built = 0
        RConfigLogger.d("T") { "d".also { built++ } }
        RConfigLogger.i("T") { "i".also { built++ } }
        RConfigLogger.w("T") { "w".also { built++ } }
        RConfigLogger.e("T") { "e".also { built++ } }
        assertEquals(4, built)
    }
}
