package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.local.RemoteConfigLocalStore
import com.mobilebytelabs.remoteconfig.local.appSettings
import com.mobilebytelabs.remoteconfig.log.RConfigLogger
import com.mobilebytelabs.remoteconfig.model.RealtimeInfo
import com.mobilebytelabs.remoteconfig.model.SdkSettings
import com.mobilebytelabs.remoteconfig.network.ConfigEvent
import com.mobilebytelabs.remoteconfig.network.ConfigFetchResult
import com.mobilebytelabs.remoteconfig.network.RemoteConfigService
import com.mobilebytelabs.remoteconfig.realtime.RealtimeChannel
import com.mobilebytelabs.remoteconfig.realtime.RealtimeConnector
import com.russhwolf.settings.Settings
import io.github.mobilebytelabs.kmptoolkit.observe.observeInit
import io.ktor.client.HttpClient
import io.ktor.util.date.GMTDate
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.concurrent.atomics.AtomicReference
import kotlin.concurrent.atomics.ExperimentalAtomicApi
import kotlin.jvm.JvmOverloads
import kotlin.jvm.JvmStatic
import kotlin.time.ExperimentalTime
import kotlin.time.Instant
import kotlin.uuid.ExperimentalUuidApi
import kotlin.uuid.Uuid

/**
 * The parameter API, shaped like Firebase Remote Config: [fetch] downloads, [activate] makes the
 * download what getters return, and every value reports its [ValueSource].
 *
 * ```
 * val rc = RemoteConfig(service, RemoteConfigLocalStore(), defaults)
 * rc.fetchAndActivate()
 * if (rc.getBoolean("new_checkout") == true) …
 * ```
 *
 * Separating the two steps is what lets an app fetch in the background and apply at a moment of
 * its choosing — the next launch, a screen change — so a value never flips under a user mid-flow.
 *
 * Construction restores, in this order, the SDK settings (so a kill switch set by the server is
 * honoured offline, before any fetch), the last activated parameters and groups, and the last fetch
 * status and time. A second instance over the same store therefore reads exactly what the first
 * activated. Every platform facade (Android/Java, Swift, JS) wraps this one class.
 *
 * Analytics: every fetch (with its status) and every activation that changed values is reported,
 * plus anything the app sends through [logEvent], batched by a persisted queue (see EventQueue).
 * Call [flushEvents] when the app goes to the background. Nothing is collected without a device id,
 * and nothing at all once the server's kill switch is off — one `kill_switch` event, then silence.
 *
 * Real-time: [addOnConfigUpdateListener] opens a socket on the app's realtime channel; each publish
 * refetches (past the fetch interval) and reports which keys changed — fetched, NOT activated, as
 * Firebase does. Best-effort: when the socket is refused or dropped, keep calling [fetch].
 */
@OptIn(ExperimentalAtomicApi::class)
class RemoteConfig(
    private val service: RemoteConfigService,
    private val store: RemoteConfigLocalStore,
    defaults: JsonObject = JsonObject(emptyMap()),
    private val clock: () -> Long = { GMTDate().timestamp },
    /** Where background flushes and the realtime socket run; tests pass their own. */
    private val eventScope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
    /** How realtime sockets are opened; defaults to the service's own HTTP client. */
    realtimeConnector: RealtimeConnector? = null,
) {
    private val client = RemoteConfigClient(defaults)
    private val activationCount = MutableStateFlow(0)

    /** Ticks each time [activate] applies new values — what the value flows re-read on. */
    val activations: StateFlow<Int> = activationCount.asStateFlow()
    private val events = store.eventQueue(clock, {
        service.sendEvents(it)
    }, backoffBaseSeconds = { client.settings().backoffBaseSeconds })

    /** Outcome of the most recent [fetch]; [FetchStatus.NO_FETCH_YET] on a fresh install. */
    var lastFetchStatus: FetchStatus = FetchStatus.NO_FETCH_YET
        private set

    /** When a fetch last reached the network (success or failure); null if never. */
    var lastFetchTimeMs: Long? = null
        private set

    /** The SDK settings in effect: last served by the dashboard, or restored from cache. */
    val settings: SdkSettings get() = client.settings()

    private val listeners = AtomicReference(emptyList<ConfigUpdateListener>())
    private var realtimeInfo: RealtimeInfo? = store.loadRealtime()

    /** Broadcast versions → one worker; CONFLATED, so a burst during a refetch costs one more. */
    private val refetchSignals = kotlinx.coroutines.channels.Channel<Int>(kotlinx.coroutines.channels.Channel.CONFLATED)
    private var refetchWorker: Job? = null
    private val channel = RealtimeChannel(
        scope = eventScope,
        onUpdate = { version, _ -> onBroadcast(version) },
        connector = realtimeConnector ?: service.realtimeConnector(),
    )

    /** True while the realtime socket is joined. */
    val isRealtimeConnected: Boolean get() = channel.isConnected

    init {
        // A relaunch runs its first request next to the database too, not only the second.
        store.loadFunctionRegion()?.let { service.functionRegion = it }
        store.loadSettings()?.let(client::acceptSettings)
        store.loadActiveParameters()?.let(client::acceptCached)
        client.acceptCachedGroups(store.loadGroups())
        client.acceptCachedExperiments(store.loadExperiments())
        lastFetchStatus = store.loadFetchStatus()
            ?.let { s -> FetchStatus.entries.firstOrNull { it.name == s } }
            ?: FetchStatus.NO_FETCH_YET
        lastFetchTimeMs = store.loadFetchAtMs()
        if (!client.settings().enabled || !service.hasDeviceId) events.stop()
    }

    /**
     * Download the values the server resolved for this device, without applying them.
     *
     * Honours the server's minimum fetch interval ([FetchStatus.THROTTLED]) and kill switch
     * ([FetchStatus.DISABLED]) — neither makes a request. A failure keeps the active values.
     *
     * @param minimumIntervalSeconds shorten the server's interval for this call — for development
     *   builds, as Firebase's `fetch(minimumFetchIntervalInSeconds)`. Never below the SDK's 60 s
     *   floor, and the kill switch still wins.
     */
    suspend fun fetch(minimumIntervalSeconds: Long? = null): FetchStatus =
        fetch(minimumIntervalSeconds, bypassInterval = false)

    private suspend fun fetch(minimumIntervalSeconds: Long?, bypassInterval: Boolean): FetchStatus {
        val now = clock()
        val wasEnabled = client.settings().enabled
        var requested = false
        val status = when {
            // Disabled: no request inside the server's interval (nor for a realtime nudge), but one
            // check-in per interval — otherwise re-enabling could never reach this install.
            !wasEnabled && !client.intervalElapsed(lastFetchTimeMs, now) -> FetchStatus.DISABLED

            wasEnabled && !bypassInterval && !client.shouldFetch(
                lastFetchTimeMs,
                now,
                minimumIntervalSeconds,
            ) -> FetchStatus.THROTTLED

            else -> when (val r = service.fetchConfigs(screen = null).also { requested = true }) {
                is ConfigFetchResult.Success -> {
                    client.stage(r.envelope)
                    store.saveSettings(r.envelope.settings)
                    // The server omits the channel under the kill switch or with realtime off.
                    realtimeInfo = r.envelope.realtime
                    store.saveRealtime(r.envelope.realtime)
                    store.saveFunctionRegion(service.functionRegion)
                    syncRealtime()
                    if (client.settings().enabled) FetchStatus.SUCCESS else FetchStatus.DISABLED
                }

                is ConfigFetchResult.Rejected -> {
                    RConfigLogger.w(TAG) { "fetch rejected: ${r.code} (${r.status})" }
                    FetchStatus.FAILURE
                }

                is ConfigFetchResult.Unavailable -> FetchStatus.FAILURE
            }
        }
        lastFetchStatus = status
        // Only an attempt that reached the network moves the clock the interval is measured from —
        // a disabled check-in included, or a disabled install would ask on every call.
        val reachedNetwork = requested
        if (reachedNetwork) lastFetchTimeMs = now
        store.saveFetch(status.name, if (reachedNetwork) now else null)
        // A fetch while disabled sends no event: the kill switch means "stop talking to us".
        if (status != FetchStatus.DISABLED) events.add(event("fetch", status = status.name.lowercase()))
        if (!wasEnabled && client.settings().enabled && service.hasDeviceId) events.resume()
        if (wasEnabled && !client.settings().enabled) {
            events.enqueue(event("kill_switch"))
            events.flush(force = true)
            events.stop()
        }
        return status
    }

    /**
     * Make the last fetched values the active ones and persist them. Returns false when there was
     * nothing new to apply.
     */
    fun activate(): Boolean {
        val changed = client.activate()
        if (changed) {
            store.saveActive(client.activeParameters(), client.activeGroups(), client.activeExperiments())
            exposed.clear()
            emit(event("activate"))
            activationCount.update { it + 1 }
        }
        return changed
    }

    /** [fetch] then [activate]; true when the active values changed. */
    suspend fun fetchAndActivate(): Boolean = fetch() == FetchStatus.SUCCESS && activate()

    fun getValue(key: String): RemoteConfigValue = client.valueOf(key.also(::exposed))

    /** Experiments already reported as exposed since the last activation (05). */
    private val exposed = mutableSetOf<String>()

    /**
     * Reading a key that an experiment variant set is what counts as exposure: report it once per
     * experiment per activation — the server keeps the FIRST exposure per device, so repeats are noise.
     */
    private fun exposed(key: String) {
        val e = client.activeExperiments().firstOrNull { key in it.keys } ?: return
        if (!exposed.add(e.experimentId)) return
        emit(event("param_exposure", paramKey = key, experimentId = e.experimentId, variantId = e.variantId))
    }

    /**
     * Report an app event, as Firebase Analytics' `logEvent`: [name] and param keys are snake_case
     * (`^[a-z][a-z0-9_]{0,63}$`), with at most ten params of String, Number or Boolean. An invalid
     * event is dropped here rather than poisoning the batch it would travel in.
     */
    fun logEvent(name: String, params: Map<String, Any> = emptyMap()) {
        if (!SNAKE.matches(name) || params.size > 10 || !params.keys.all(SNAKE::matches)) return
        val values = params.mapValues { (_, v) ->
            when (v) {
                is String -> JsonPrimitive(v)
                is Number -> JsonPrimitive(v)
                is Boolean -> JsonPrimitive(v)
                else -> return
            }
        }
        emit(event("custom", name = name, params = values))
    }

    /**
     * Be told when a publish changes this app's values — the socket opens with the first listener and
     * closes when the last one is removed. [ConfigUpdate.updatedKeys] are FETCHED, not active: call
     * [activate] when the app is ready to apply them.
     */
    fun addOnConfigUpdateListener(listener: ConfigUpdateListener): ListenerRegistration {
        update(listeners) { it + listener }
        syncRealtime()
        return ListenerRegistration {
            update(listeners) { it - listener }
            syncRealtime()
        }
    }

    private fun syncRealtime() {
        val info = realtimeInfo
        if (listeners.load().isEmpty() || info == null || !client.settings().enabled) {
            channel.close()
        } else {
            channel.connect(info)
        }
    }

    /**
     * Refetch on the FIRST broadcast at once — no debounce, which cost 500 ms on every update — and
     * collapse a burst that arrives during the refetch into a single follow-up. A version this
     * install already refetched for is skipped.
     */
    private fun onBroadcast(version: Int) {
        RConfigLogger.i(TAG) { "RC_REALTIME_RECEIVED version=$version" }
        if (refetchWorker?.isActive != true) {
            refetchWorker = eventScope.launch {
                var handled = 0
                for (v in refetchSignals) {
                    if (v <= handled) continue
                    handled = v
                    refetch(v)
                }
            }
        }
        refetchSignals.trySend(version)
    }

    private suspend fun refetch(version: Int) {
        val status = fetch(null, bypassInterval = true)
        val targets = listeners.load()
        if (status == FetchStatus.SUCCESS) {
            val keys = client.pendingChangedKeys()
            // The marker the latency harness (scripts/realtime-latency.sh) waits for.
            RConfigLogger.i(TAG) { "RC_REALTIME_UPDATE version=$version keys=${keys.sorted().joinToString(",")}" }
            targets.forEach { it.onUpdate(ConfigUpdate(keys)) }
        } else if (status != FetchStatus.DISABLED) {
            targets.forEach { it.onError(status) }
        }
    }

    /** Send queued events now — call when the app goes to the background. */
    suspend fun flushEvents() = events.flush(force = true)

    private fun emit(e: ConfigEvent) {
        events.enqueue(e)
        eventScope.launch { events.flush(force = false) }
    }

    @OptIn(ExperimentalUuidApi::class, ExperimentalTime::class)
    private fun event(
        type: String,
        status: String? = null,
        name: String? = null,
        params: Map<String, JsonPrimitive>? = null,
        paramKey: String? = null,
        experimentId: String? = null,
        variantId: String? = null,
    ) = ConfigEvent(
        eventId = Uuid.random().toString(),
        type = type,
        at = Instant.fromEpochMilliseconds(clock()).toString(),
        status = status,
        name = name,
        params = params,
        paramKey = paramKey,
        experimentId = experimentId,
        variantId = variantId,
    )

    /** Every known key, or one group's keys. */
    fun getAll(group: String? = null): Map<String, RemoteConfigValue> = client.getAll(group)

    // Typed getters: skip a value of the wrong type and fall through to the next source, so a
    // server-side type change can never crash or blank an app that shipped a typed default.
    fun getString(key: String): String? = client.getString(key.also(::exposed))
    fun getBoolean(key: String): Boolean? = client.getBoolean(key.also(::exposed))
    fun getLong(key: String): Long? = client.getLong(key.also(::exposed))
    fun getDouble(key: String): Double? = client.getDouble(key.also(::exposed))
    fun getJson(key: String): JsonObject? = client.getJson(key.also(::exposed))

    /**
     * The app's ONE instance. Initialise it once — by hand at startup, or inside a DI provider
     * (Koin `remoteConfig(options)`, a Hilt/Dagger `@Provides`) — and every path, injected or
     * [instance], gets the same object, so values, the live-update socket and templates are shared.
     */
    companion object {
        private const val TAG = "RemoteConfig"
        private val SNAKE = Regex("^[a-z][a-z0-9_]{0,63}$")
        private val shared = AtomicReference<RConfigCore?>(null)

        /**
         * Creates the instance on the first call; later calls return that one and ignore their arguments.
         * [settings] is where activated values, the device id and the outbox live — per app by default.
         */
        @JvmStatic
        @JvmOverloads
        fun initialize(
            options: RConfigOptions,
            httpClient: HttpClient,
            settings: Settings = appSettings(options.packageName),
        ): RemoteConfig {
            shared.load()?.let { return it.remoteConfig }
            val candidate = observedInit { RConfigCore(options, httpClient, settings) }
            return if (shared.compareAndSet(null, candidate)) candidate.remoteConfig else shared.load()!!.remoteConfig
        }

        @JvmStatic
        val isInitialized: Boolean get() = shared.load() != null

        /** The instance, for code outside DI. Throws until [initialize] ran. */
        @JvmStatic
        val instance: RemoteConfig get() = core.remoteConfig

        /** The wiring behind [instance] — what the template hosts render from. */
        @JvmStatic
        val core: RConfigCore
            get() = shared.load() ?: error("RemoteConfig.initialize(options, httpClient) has not been called")

        /** For tests only: forget the instance so the next [initialize] creates a fresh one. */
        fun resetForTesting() = shared.store(null)
    }
}

@OptIn(ExperimentalAtomicApi::class)
private inline fun <T> update(ref: AtomicReference<T>, f: (T) -> T) {
    while (true) {
        val cur = ref.load()
        if (ref.compareAndSet(cur, f(cur))) return
    }
}

/** What a real-time update changed: parameter keys whose fetched value differs from the active one. */
data class ConfigUpdate(val updatedKeys: Set<String>)

/** Firebase's `ConfigUpdateListener`. */
interface ConfigUpdateListener {
    fun onUpdate(update: ConfigUpdate)

    /** The refetch a publish triggered did not succeed; the active values are unchanged. */
    fun onError(status: FetchStatus) {}
}

/** Returned by [RemoteConfig.addOnConfigUpdateListener]; [remove] stops the listener. */
fun interface ListenerRegistration {
    fun remove()
}

/**
 * Reports the SDK's one initialisation through cmp-observe. Like the SDK-version lookup in
 * RemoteConfigService, metadata comes from the external cmp-observe artifact, so a failure to
 * resolve it initialises without telemetry rather than failing the app's startup.
 */
private inline fun <T> observedInit(crossinline create: () -> T): T {
    val meta = runCatching { cmpMetadata() }.getOrNull() ?: return create()
    return observeInit(meta) { create() }
}
