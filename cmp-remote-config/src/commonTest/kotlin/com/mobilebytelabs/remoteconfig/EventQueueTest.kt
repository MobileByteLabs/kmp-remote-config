package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.analytics.EventQueue
import com.mobilebytelabs.remoteconfig.network.ConfigEvent
import com.russhwolf.settings.MapSettings
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Batching contract for analytics (parity sub-plan 06 T4). */
class EventQueueTest {

    private class Sink(var ok: Boolean = true) {
        val batches = mutableListOf<List<ConfigEvent>>()
        suspend fun post(events: List<ConfigEvent>): Boolean {
            batches += events
            return ok
        }
    }

    private fun ev(i: Int) = ConfigEvent(eventId = "e$i", type = "activate", at = "2026-11-28T00:00:00Z")

    @Test
    fun holds_events_below_the_batch_size_and_flushes_at_twenty() = runTest {
        var now = 0L
        val sink = Sink()
        val q = EventQueue(MapSettings(), clock = { now }, post = sink::post)
        repeat(19) { q.add(ev(it)) }
        assertEquals(0, sink.batches.size)
        q.add(ev(19))
        assertEquals(listOf(20), sink.batches.map { it.size })
        assertEquals(0, q.size)
    }

    @Test
    fun flushes_after_thirty_seconds_even_when_small() = runTest {
        var now = 0L
        val sink = Sink()
        val q = EventQueue(MapSettings(), clock = { now }, post = sink::post)
        q.add(ev(1))
        now = 29_000
        q.add(ev(2))
        assertEquals(0, sink.batches.size)
        now = 31_000
        q.add(ev(3))
        assertEquals(listOf(3), sink.batches.map { it.size })
    }

    @Test
    fun posts_at_most_one_hundred_per_request() = runTest {
        var now = 0L
        val sink = Sink(ok = false)
        val q = EventQueue(MapSettings(), clock = { now }, post = sink::post)
        repeat(250) { q.add(ev(it)) } // the first flush fails and backs off, so all 250 stay queued
        sink.ok = true
        sink.batches.clear()
        now = 3_600_000
        q.flush(force = true)
        assertEquals(listOf(100, 100, 50), sink.batches.map { it.size })
    }

    @Test
    fun survives_a_restart_and_caps_at_five_hundred_dropping_the_oldest() = runTest {
        val settings = MapSettings()
        val down = Sink(ok = false)
        val q = EventQueue(settings, clock = { 0L }, post = down::post)
        repeat(510) { q.add(ev(it)) }
        assertEquals(500, q.size)

        val up = Sink()
        val restarted = EventQueue(settings, clock = { 0L }, post = up::post)
        assertEquals(500, restarted.size)
        restarted.flush(force = true)
        assertEquals("e10", up.batches.first().first().eventId)
        assertEquals(0, restarted.size)
    }

    @Test
    fun a_failed_post_backs_off_before_the_next_attempt() = runTest {
        var now = 0L
        val sink = Sink(ok = false)
        val q = EventQueue(MapSettings(), clock = { now }, post = sink::post, backoffBaseSeconds = { 2 })
        repeat(20) { q.add(ev(it)) } // first attempt fails
        val attempts = sink.batches.size
        now = 1_000
        q.add(ev(100))
        assertEquals(attempts, sink.batches.size, "retried inside the backoff window")
        now = 60_000
        q.add(ev(101))
        assertTrue(sink.batches.size > attempts)
    }

    @Test
    fun a_stopped_queue_drops_new_events_and_sends_nothing() = runTest {
        val sink = Sink()
        val q = EventQueue(MapSettings(), clock = { 0L }, post = sink::post)
        q.add(ev(1))
        q.flush(force = true)
        q.stop()
        q.add(ev(2))
        q.flush(force = true)
        assertEquals(listOf(listOf("e1")), sink.batches.map { b -> b.map { it.eventId } })
    }
}

/** Two queues over one Settings (facade + ViewModel) must not overwrite each other — found on device. */
class EventQueueIsolationTest {
    @Test
    fun queues_with_different_keys_keep_their_own_events() = runTest {
        val settings = MapSettings()
        val down: suspend (List<ConfigEvent>) -> Boolean = { false }
        val a = EventQueue(settings, clock = { 0L }, post = down, key = "a")
        val b = EventQueue(settings, clock = { 0L }, post = down, key = "b")
        a.add(ConfigEvent("a1", "activate", "2026-11-28T00:00:00Z"))
        b.add(
            ConfigEvent("b1", "impression", "2026-11-28T00:00:00Z", configId = "8afa967b-2e33-4774-89d1-46468d55c7d4"),
        )
        a.add(ConfigEvent("a2", "activate", "2026-11-28T00:00:00Z"))
        assertEquals(1, EventQueue(settings, clock = { 0L }, post = down, key = "b").size)
        assertEquals(2, EventQueue(settings, clock = { 0L }, post = down, key = "a").size)
    }
}
