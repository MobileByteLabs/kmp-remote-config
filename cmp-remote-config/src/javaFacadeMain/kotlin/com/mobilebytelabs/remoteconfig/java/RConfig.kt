package com.mobilebytelabs.remoteconfig.java

import com.mobilebytelabs.remoteconfig.ConfigUpdate
import com.mobilebytelabs.remoteconfig.ConfigUpdateListener
import com.mobilebytelabs.remoteconfig.FetchStatus
import com.mobilebytelabs.remoteconfig.RConfigCore
import com.mobilebytelabs.remoteconfig.RConfigOptions
import com.mobilebytelabs.remoteconfig.RemoteConfig
import com.mobilebytelabs.remoteconfig.ValueSource
import io.ktor.client.HttpClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Firebase's `OnCompleteListener`, minus the Task: one callback, on the main thread. */
fun interface OnCompleteListener<T> {
    fun onComplete(result: T, error: Throwable?)
}

/** Fired on the main thread with the keys a publish changed. */
fun interface OnConfigUpdateListener {
    fun onUpdate(updatedKeys: Set<String>)
}

/**
 * Java (and plain Kotlin-on-JVM) entry point, shaped like `FirebaseRemoteConfig`: no `suspend`,
 * no Kotlin-only types in a signature, every callback on the main thread (Android's main looper,
 * the AWT event thread on desktop).
 *
 * ```java
 * RConfigOptions options = new RConfigOptions("rck_test_…", "com.example.app", BuildConfig.VERSION_NAME);
 * RConfig rc = RConfig.initialize(options);          // needs a Ktor engine (e.g. ktor-client-okhttp) on the classpath
 * rc.fetchAndActivate((changed, error) -> render(rc.getString("welcome_title")));
 * ```
 */
class RConfig private constructor(val core: RConfigCore) {

    /** The Kotlin facade, for code that wants coroutines after all. */
    val remoteConfig: RemoteConfig get() = core.remoteConfig

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /** Fetches and, when something new arrived, activates it. `result` is true when values changed. */
    fun fetchAndActivate(listener: OnCompleteListener<Boolean>) {
        scope.launch {
            val outcome = runCatching { remoteConfig.fetchAndActivate() }
            runOnMain { listener.onComplete(outcome.getOrDefault(false), outcome.exceptionOrNull()) }
        }
    }

    /** Fetches without activating; `result` is the fetch status name (`SUCCESS`, `THROTTLED`, …). */
    fun fetch(listener: OnCompleteListener<String>) {
        scope.launch {
            val outcome = runCatching { remoteConfig.fetch() }
            runOnMain { listener.onComplete(outcome.getOrDefault(FetchStatus.FAILURE).name, outcome.exceptionOrNull()) }
        }
    }

    fun activate(): Boolean = remoteConfig.activate()

    // Firebase semantics: a primitive with the static default when nothing is set anywhere.
    fun getString(key: String): String = remoteConfig.getValue(key).asString()
    fun getBoolean(key: String): Boolean = remoteConfig.getValue(key).asBoolean()
    fun getLong(key: String): Long = remoteConfig.getValue(key).asLong()
    fun getDouble(key: String): Double = remoteConfig.getValue(key).asDouble()

    /** `STATIC`, `DEFAULT` or `REMOTE` — where [getString] and friends got the value. */
    fun getSource(key: String): ValueSource = remoteConfig.getValue(key).source

    fun getKeys(): Set<String> = remoteConfig.getAll().keys

    /** Last fetch outcome name; `NO_FETCH_YET` on a fresh install. */
    fun getLastFetchStatus(): String = remoteConfig.lastFetchStatus.name

    fun addOnConfigUpdateListener(listener: OnConfigUpdateListener): ListenerHandle {
        val reg = remoteConfig.addOnConfigUpdateListener(object : ConfigUpdateListener {
            override fun onUpdate(update: ConfigUpdate) = runOnMain { listener.onUpdate(update.updatedKeys) }
        })
        return ListenerHandle { reg.remove() }
    }

    @JvmOverloads
    fun logEvent(name: String, params: Map<String, Any> = emptyMap()) = remoteConfig.logEvent(name, params)

    /** Sends queued analytics now — call when the app leaves the foreground. */
    fun flushEvents() {
        scope.launch { remoteConfig.flushEvents() }
    }

    fun setCustomSignals(signals: Map<String, Any?>) = core.signals.set(signals)

    companion object {
        @Volatile private var instance: RConfig? = null

        /**
         * Starts the SDK once per process; later calls return the first instance. Without an
         * [httpClient], Ktor picks the engine on the classpath (`ktor-client-okhttp` or `-cio`).
         */
        @JvmStatic
        @JvmOverloads
        fun initialize(options: RConfigOptions, httpClient: HttpClient? = null): RConfig =
            instance ?: synchronized(this) {
                instance
                    ?: RemoteConfig.initialize(options, httpClient ?: HttpClient()).let {
                        RConfig(RemoteConfig.core)
                    }.also {
                        instance =
                            it
                    }
            }

        /** Tests: an instance over a caller-built core (e.g. in-memory settings), not the singleton. */
        internal fun of(core: RConfigCore): RConfig = RConfig(core)

        @JvmStatic
        fun getInstance(): RConfig = instance ?: error("call RConfig.initialize(options) first")
    }
}

/** Stops an update listener. */
fun interface ListenerHandle {
    fun remove()
}

/** Runs [block] on the platform's UI thread. */
internal expect fun runOnMain(block: () -> Unit)
