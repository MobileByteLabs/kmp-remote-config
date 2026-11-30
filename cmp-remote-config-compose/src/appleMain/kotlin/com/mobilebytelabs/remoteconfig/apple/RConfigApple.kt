package com.mobilebytelabs.remoteconfig.apple

import com.mobilebytelabs.remoteconfig.ConfigUpdate
import com.mobilebytelabs.remoteconfig.ConfigUpdateListener
import com.mobilebytelabs.remoteconfig.RConfigCore
import com.mobilebytelabs.remoteconfig.RConfigOptions
import com.mobilebytelabs.remoteconfig.RemoteConfig
import io.ktor.client.HttpClient
import io.ktor.client.engine.darwin.Darwin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import platform.Foundation.NSError
import platform.Foundation.NSLocalizedDescriptionKey

/**
 * The Swift-facing SDK: completion handlers instead of `suspend`, plain Swift-bridgeable types,
 * every callback on the main queue. The `RConfig` Swift package wraps this in async/await.
 */
class RConfigApple private constructor(val core: RConfigCore) {

    val remoteConfig: RemoteConfig get() = core.remoteConfig

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /** `changed` is true when new values were activated. */
    fun fetchAndActivate(completion: (changed: Boolean, error: NSError?) -> Unit) {
        scope.launch {
            val outcome = runCatching { remoteConfig.fetchAndActivate() }
            withContext(Dispatchers.Main) {
                completion(outcome.getOrDefault(false), outcome.exceptionOrNull()?.toNSError())
            }
        }
    }

    fun activate(): Boolean = remoteConfig.activate()

    fun getString(key: String): String = remoteConfig.getValue(key).asString()
    fun getBoolean(key: String): Boolean = remoteConfig.getValue(key).asBoolean()
    fun getLong(key: String): Long = remoteConfig.getValue(key).asLong()
    fun getDouble(key: String): Double = remoteConfig.getValue(key).asDouble()

    /** `STATIC`, `DEFAULT` or `REMOTE`. */
    fun getSource(key: String): String = remoteConfig.getValue(key).source.name
    fun getKeys(): List<String> = remoteConfig.getAll().keys.sorted()
    fun lastFetchStatus(): String = remoteConfig.lastFetchStatus.name

    /** Returns a closure that removes the listener. */
    fun addOnConfigUpdateListener(listener: (updatedKeys: Set<String>) -> Unit): () -> Unit {
        val reg = remoteConfig.addOnConfigUpdateListener(object : ConfigUpdateListener {
            override fun onUpdate(update: ConfigUpdate) {
                scope.launch(Dispatchers.Main) { listener(update.updatedKeys) }
            }
        })
        return { reg.remove() }
    }

    fun logEvent(name: String, params: Map<String, Any>) = remoteConfig.logEvent(name, params)

    fun flushEvents() {
        scope.launch { remoteConfig.flushEvents() }
    }

    fun setCustomSignals(signals: Map<String, Any?>) = core.signals.set(signals)

    companion object {
        private var instance: RConfigApple? = null

        /** Starts the SDK once per process (URLSession transport); later calls return the first instance. */
        fun initialize(options: RConfigOptions): RConfigApple =
            instance ?: RConfigApple(RConfigCore(options, HttpClient(Darwin))).also { instance = it }

        val shared: RConfigApple get() = instance ?: error("call RConfigApple.initialize(options) first")
    }
}

private fun Throwable.toNSError(): NSError =
    NSError.errorWithDomain("RConfig", 1, mapOf<Any?, Any?>(NSLocalizedDescriptionKey to (message ?: toString())))
