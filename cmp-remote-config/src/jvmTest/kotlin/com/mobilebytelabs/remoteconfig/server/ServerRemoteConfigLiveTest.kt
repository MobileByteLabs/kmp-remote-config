package com.mobilebytelabs.remoteconfig.server

import io.ktor.client.HttpClient
import kotlinx.coroutines.runBlocking
import java.io.File
import kotlin.test.Test

/**
 * Against the DEPLOYED control plane — skipped unless RCONFIG_LIVE_TOKEN_FILE names a file holding
 * an rcp_ token (read + events). Prints what the JVM evaluator served so the caller can compare it
 * with the database and the Node SDK; reports an exposure and a goal for RCONFIG_LIVE_DEVICE.
 */
class ServerRemoteConfigLiveTest {
    @Test
    fun evaluates_and_reports_against_the_deployed_plane() {
        val tokenFile = System.getenv("RCONFIG_LIVE_TOKEN_FILE")?.takeIf { File(it).exists() } ?: return
        val app = System.getenv("RCONFIG_LIVE_APP") ?: return
        val device = System.getenv("RCONFIG_LIVE_DEVICE") ?: return
        val env = System.getenv("RCONFIG_LIVE_ENV") ?: "prod"
        val key = System.getenv("RCONFIG_LIVE_KEY") ?: return
        runBlocking {
            val rc = ServerRemoteConfig(app, File(tokenFile).readText().trim(), HttpClient(), environment = env)
            rc.init()
            val e = rc.evaluate(ServerAudience(platform = "web", device = device))
            println("LIVE jvm version=${e.version} $key=${e.getValue(key)} keys=${e.experimentKeys}")
            rc.reportExposure(e, device)
            rc.track(device, "purchase")
            rc.flush()
            println("LIVE jvm reported")
        }
    }
}
