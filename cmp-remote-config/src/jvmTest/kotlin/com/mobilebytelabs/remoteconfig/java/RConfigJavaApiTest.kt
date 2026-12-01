package com.mobilebytelabs.remoteconfig.java

import com.mobilebytelabs.remoteconfig.RConfigCore
import com.mobilebytelabs.remoteconfig.RConfigOptions
import com.mobilebytelabs.remoteconfig.ValueSource
import com.russhwolf.settings.MapSettings
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import java.io.File
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.tools.ToolProvider
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class RConfigJavaApiTest {

    /** A Java caller compiles against the facade — proves no suspend / Kotlin-only type leaked into it. */
    @Test
    fun the_facade_compiles_from_plain_java() {
        val dir = Files.createTempDirectory("rconfig-java").toFile()
        val src = File(dir, "Caller.java").apply {
            writeText(
                """
                import com.mobilebytelabs.remoteconfig.RConfigOptions;
                import com.mobilebytelabs.remoteconfig.java.*;
                import java.util.*;
                public class Caller {
                    static void use() {
                        RConfigOptions o = new RConfigOptions("rck_test_x", "a.b", "1.0");
                        o.setPlatform("android");
                        o.setDefaults(Collections.singletonMap("title", "Hi"));
                        RConfig rc = RConfig.initialize(o);
                        rc.fetchAndActivate((changed, error) -> System.out.println(changed));
                        String s = rc.getString("title");
                        boolean b = rc.getBoolean("flag");
                        long l = rc.getLong("n");
                        double d = rc.getDouble("x");
                        String source = rc.getSource("title").name();
                        ListenerHandle h = rc.addOnConfigUpdateListener(keys -> System.out.println(keys.size()));
                        h.remove();
                        rc.logEvent("purchase");
                        rc.logEvent("purchase", Collections.singletonMap("value", 3));
                        rc.flushEvents();
                        RConfig same = RConfig.getInstance();
                    }
                }
                """.trimIndent(),
            )
        }
        val javac = ToolProvider.getSystemJavaCompiler()
        val err = java.io.ByteArrayOutputStream()
        val rc = javac.run(null, null, err, "-d", dir.path, "-cp", System.getProperty("java.class.path"), src.path)
        assertEquals(0, rc, err.toString())
    }

    @Test
    fun desktop_apps_get_separate_stores() {
        val a = com.mobilebytelabs.remoteconfig.local.appSettings("test.rconfig.app.a")
        val b = com.mobilebytelabs.remoteconfig.local.appSettings("test.rconfig.app.b")
        a.putString("k", "a")
        try {
            assertNull(b.getStringOrNull("k"), "two packages must not share a store on the JVM")
        } finally {
            a.clear()
            b.clear()
        }
    }

    @Test
    fun fetch_and_activate_delivers_remote_values_with_their_source() {
        val engine = MockEngine {
            respond(
                """{"schema_version":1,"configs":[],"parameters":{"title":"Remote"},"settings":{"enabled":true,"fetch_interval_seconds":60},"parameter_groups":{}}""",
                HttpStatusCode.OK,
                headersOf(HttpHeaders.ContentType, "application/json"),
            )
        }
        val options = RConfigOptions("rck_test_x", "com.example.java", "1.0.0").apply {
            platform = "desktop"
            defaults = mapOf("title" to "Default", "retries" to 3)
        }
        // In-memory store: the default one is this machine's real Preferences node for the package.
        val rc = RConfig.of(RConfigCore(options, HttpClient(engine), MapSettings()))
        assertEquals(ValueSource.DEFAULT, rc.getSource("retries"))
        assertEquals(3L, rc.getLong("retries"))

        val done = CountDownLatch(1)
        var error: Throwable? = Throwable("not called")
        rc.fetchAndActivate { _, e ->
            error = e
            done.countDown()
        }
        assertTrue(done.await(10, TimeUnit.SECONDS))
        assertNull(error)
        assertEquals("Remote", rc.getString("title"))
        assertEquals(ValueSource.REMOTE, rc.getSource("title"))
        assertEquals("", rc.getString("never_set"))
        assertEquals(ValueSource.STATIC, rc.getSource("never_set"))
    }
}
