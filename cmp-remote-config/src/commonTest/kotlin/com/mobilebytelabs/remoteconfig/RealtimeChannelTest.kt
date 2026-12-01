package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.model.RealtimeInfo
import com.mobilebytelabs.remoteconfig.realtime.RealtimeChannel
import com.mobilebytelabs.remoteconfig.realtime.reconnectDelayMs
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The Phoenix channel a device listens on for "a version was published" (sub-plan 04 T3). */
class RealtimeChannelTest {

    private val info = RealtimeInfo("wss://x.supabase.co/realtime/v1/websocket", "anon", "rc:abc:prod")

    /** One fake socket per connection attempt: what the SDK sent, and a pipe to push server frames. */
    private class FakeSocket {
        val sent = mutableListOf<String>()
        val incoming = Channel<String>(Channel.UNLIMITED)
    }

    @Test
    fun joins_the_topic_and_reports_a_broadcast() = runTest {
        val socket = FakeSocket()
        val urls = mutableListOf<String>()
        val updates = mutableListOf<Pair<Int, Set<String>>>()
        val ch = RealtimeChannel(
            scope = backgroundScope,
            onUpdate = { v, keys -> updates += v to keys },
            connector = { url, session ->
                urls += url
                session(socket.incoming) { socket.sent += it }
            },
        )
        ch.connect(info)
        runCurrent()
        assertEquals("wss://x.supabase.co/realtime/v1/websocket?apikey=anon&vsn=1.0.0", urls.single())
        assertTrue(socket.sent.first().contains("\"topic\":\"realtime:rc:abc:prod\""))
        assertTrue(socket.sent.first().contains("\"event\":\"phx_join\""))

        socket.incoming.send(
            """{"topic":"realtime:rc:abc:prod","event":"phx_reply","payload":{"status":"ok"},"ref":"1"}""",
        )
        socket.incoming.send(
            """{"topic":"realtime:rc:abc:prod","event":"broadcast","payload":{"event":"update","type":"broadcast","payload":{"version":7,"changed_keys":["theme","limit"]}},"ref":null}""",
        )
        runCurrent()
        assertEquals(listOf(7 to setOf("theme", "limit")), updates)
    }

    @Test
    fun heartbeats_every_25_seconds() = runTest {
        val socket = FakeSocket()
        val ch = RealtimeChannel(backgroundScope, { _, _ -> }, connector = { _, s ->
            s(socket.incoming) {
                socket.sent +=
                    it
            }
        })
        ch.connect(info)
        runCurrent()
        advanceTimeBy(50_001)
        assertEquals(2, socket.sent.count { "\"event\":\"heartbeat\"" in it })
    }

    @Test
    fun a_dropped_socket_reconnects_after_a_backoff() = runTest {
        var attempts = 0
        val ch = RealtimeChannel(
            backgroundScope,
            { _, _ -> },
            connector = { _, _ ->
                attempts++
                throw IllegalStateException("refused")
            },
            random = Random(1),
        )
        ch.connect(info)
        runCurrent()
        assertEquals(1, attempts)
        advanceTimeBy(1_001) // first retry waits at most 1 s
        assertEquals(2, attempts)
        // Full jitter averages half the cap: ~31 s over the first six retries, then ~30 s each,
        // so ~17 attempts in six minutes — versus 360 with a fixed 1 s retry.
        advanceTimeBy(60_000 * 6)
        assertTrue(attempts in 8..30, "backoff should grow towards 60 s, got $attempts attempts")
    }

    @Test
    fun close_stops_reconnecting() = runTest {
        var attempts = 0
        val ch =
            RealtimeChannel(backgroundScope, { _, _ -> }, connector = { _, _ ->
                attempts++
                throw IllegalStateException()
            })
        ch.connect(info)
        runCurrent()
        ch.close()
        advanceTimeBy(600_000)
        assertEquals(1, attempts)
        assertEquals(false, ch.isConnected)
    }

    @Test
    fun backoff_is_full_jitter_capped_at_sixty_seconds() {
        val r = Random(42)
        repeat(100) { assertTrue(reconnectDelayMs(0, r) in 0..1_000) }
        repeat(100) { assertTrue(reconnectDelayMs(20, r) in 0..60_000) }
    }
}
