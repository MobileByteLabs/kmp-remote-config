package com.mobilebytelabs.remoteconfig.analytics

import com.mobilebytelabs.remoteconfig.network.ConfigEvent
import com.russhwolf.settings.Settings
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlin.concurrent.atomics.AtomicReference
import kotlin.concurrent.atomics.ExperimentalAtomicApi

/**
 * Persisted outbox for analytics events: one POST per batch instead of one per event.
 *
 * Flushes when [BATCH] events are waiting or [INTERVAL_MS] has passed since the last send, checked
 * on every [add]; call [flush] with `force = true` when the app goes to the background. A send carries
 * at most [MAX_PER_POST]; a failure keeps the events and waits `backoffBase × 2^failures` seconds.
 * The queue lives in [Settings], so events taken offline or just before a kill are sent next launch.
 * At [CAP] the oldest are dropped — analytics must never grow storage without bound.
 *
 * [enqueue] never suspends (for `activate()` / `logEvent()`, which mirror Firebase's non-suspending
 * API); only [flush] sends, and one flush runs at a time.
 *
 * ponytail: at [CAP] an enqueue can trim the head while a flush is posting it, so that batch's
 * events may be sent and also dropped — harmless at 500 queued; lock enqueue too if it ever matters.
 * ponytail: no background timer — a quiet app flushes on its next event or on [flush]; add a
 * timer only if 30 s freshness matters for an app that emits nothing after its last event.
 */
@OptIn(ExperimentalAtomicApi::class)
class EventQueue(
    private val settings: Settings,
    private val clock: () -> Long,
    private val post: suspend (List<ConfigEvent>) -> Boolean,
    private val backoffBaseSeconds: () -> Int = { 2 },
    /** One key per consumer: two queues on one key overwrite each other's persisted list. */
    private val key: String = KEY,
) {
    private val mutex = Mutex()
    private val queue = AtomicReference(load())
    private val pending: List<ConfigEvent> get() = queue.load()
    private var lastSentMs = clock()
    private var failures = 0
    private var retryAtMs = 0L
    private var stopped = false

    val size: Int get() = pending.size

    /** Queue and persist without sending. */
    fun enqueue(event: ConfigEvent) {
        if (stopped) return
        update { (it + event).takeLast(CAP) }
    }

    /** Queue, then send if a threshold is reached. */
    suspend fun add(event: ConfigEvent) {
        enqueue(event)
        flush(force = false)
    }

    /** Send what is due; `force` ignores the size/interval thresholds (not the backoff when failing). */
    suspend fun flush(force: Boolean = true) = mutex.withLock {
        if (stopped && pending.isEmpty()) return@withLock
        val now = clock()
        if (now < retryAtMs) return@withLock
        if (!force && pending.size < BATCH && now - lastSentMs < INTERVAL_MS) return@withLock
        while (pending.isNotEmpty()) {
            val batch = pending.take(MAX_PER_POST)
            if (!post(batch)) {
                failures++
                retryAtMs = now + backoffBaseSeconds() * 1000L * (1L shl (failures - 1).coerceAtMost(10))
                return@withLock
            }
            failures = 0
            retryAtMs = 0
            lastSentMs = now
            update { it.drop(batch.size) }
        }
    }

    /** Kill switch: send nothing new from now on. Whatever is already queued may still be flushed once. */
    fun stop() {
        stopped = true
    }

    /** The kill switch was lifted. */
    fun resume() {
        stopped = false
    }

    private fun load(): List<ConfigEvent> = settings.getStringOrNull(key)
        ?.let { runCatching { json.decodeFromString(LIST, it) }.getOrNull() } ?: emptyList()

    private inline fun update(f: (List<ConfigEvent>) -> List<ConfigEvent>) {
        while (true) {
            val cur = queue.load()
            val next = f(cur)
            if (queue.compareAndSet(cur, next)) {
                settings.putString(key, json.encodeToString(LIST, next))
                return
            }
        }
    }

    companion object {
        const val BATCH = 20
        const val INTERVAL_MS = 30_000L
        const val MAX_PER_POST = 100
        const val CAP = 500
        const val KEY = "rc_event_queue"
        private val LIST = ListSerializer(ConfigEvent.serializer())
        private val json = Json {
            ignoreUnknownKeys = true
            explicitNulls = false
        }
    }
}
