package com.mobilebytelabs.remoteconfig.local

import com.mobilebytelabs.remoteconfig.model.RemoteConfigItem
import com.mobilebytelabs.remoteconfig.model.SdkSettings
import com.russhwolf.settings.Settings
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlin.jvm.JvmOverloads

class RemoteConfigLocalStore(private val settings: Settings = defaultSettings()) {
    /** The persisted analytics outbox shares this store's [Settings]. */
    fun eventQueue(
        clock: () -> Long,
        post: suspend (List<com.mobilebytelabs.remoteconfig.network.ConfigEvent>) -> Boolean,
        backoffBaseSeconds: () -> Int,
        key: String = com.mobilebytelabs.remoteconfig.analytics.EventQueue.KEY,
    ) = com.mobilebytelabs.remoteconfig.analytics.EventQueue(settings, clock, post, backoffBaseSeconds, key)

    /**
     * When this install first ran the SDK, recorded on the first call and returned unchanged ever
     * after — the `first_open` targeting signal ("users who installed after the redesign").
     */
    fun firstOpenMs(nowMs: Long): Long =
        settings.getLongOrNull(KEY_FIRST_OPEN) ?: nowMs.also { settings.putLong(KEY_FIRST_OPEN, it) }

    fun getImpressions(configId: String): Int = settings.getInt("rc_${configId}_impressions", 0)

    fun incrementImpressions(configId: String, currentTimeMs: Long) {
        settings.putInt("rc_${configId}_impressions", getImpressions(configId) + 1)
        settings.putLong("rc_${configId}_last_shown", currentTimeMs)
    }

    fun getLastShownMs(configId: String): Long = settings.getLong("rc_${configId}_last_shown", 0L)

    fun getHoursSinceLastShown(configId: String, currentTimeMs: Long): Int {
        val lastShown = getLastShownMs(configId)
        if (lastShown == 0L) return Int.MAX_VALUE
        return ((currentTimeMs - lastShown) / (1000 * 60 * 60)).toInt()
    }

    /**
     * Whether the user dismissed this config at [version] or later.
     *
     * A dismissal covers the content the user saw, not the id: an operator's edit bumps the
     * config's version, and a device that dismissed the old text sees the new one. Keyed by id
     * alone, a rewritten announcement never reached anyone who had closed the original.
     */
    @JvmOverloads
    fun isDismissed(configId: String, version: Int = 1): Boolean =
        settings.getInt("rc_${configId}_dismissed_v", 0) >= version ||
            // Written before dismissals were versioned, when version 1 was the only version.
            (version <= 1 && settings.getBoolean("rc_${configId}_dismissed", false))

    @JvmOverloads
    fun markDismissed(configId: String, version: Int = 1) {
        settings.putInt("rc_${configId}_dismissed_v", version)
    }

    fun reset(configId: String) {
        settings.remove("rc_${configId}_impressions")
        settings.remove("rc_${configId}_last_shown")
        settings.remove("rc_${configId}_dismissed")
        settings.remove("rc_${configId}_dismissed_v")
    }

    // --- Last-good config cache -------------------------------------------------
    // Persists the most recent active config so the host can render INSTANTLY from
    // cache while a fresh fetch runs in the background (or the network is slow/blocked).

    fun getCachedConfig(): RemoteConfigItem? = settings.getStringOrNull(KEY_LAST_CONFIG)?.let { raw ->
        runCatching { json.decodeFromString<RemoteConfigItem>(raw) }.getOrNull()
    }

    fun cacheConfig(config: RemoteConfigItem) {
        runCatching { settings.putString(KEY_LAST_CONFIG, json.encodeToString(config)) }
    }

    fun clearCachedConfig() {
        settings.remove(KEY_LAST_CONFIG)
    }

    // --- Activated parameters, settings and fetch state (parity 03) --------------------
    // What `RemoteConfig.activate()` made live, so the next launch reads the same values — offline
    // included — with source REMOTE. Settings persist separately so the kill switch is honoured
    // before the first fetch of a session (see RemoteConfigClient.acceptSettings).

    fun saveActive(
        parameters: JsonObject,
        groups: Map<String, List<String>>,
        experiments: List<com.mobilebytelabs.remoteconfig.model.ExperimentKey> = emptyList(),
    ) {
        runCatching {
            settings.putString(KEY_ACTIVE_PARAMS, parameters.toString())
            settings.putString(KEY_GROUPS, json.encodeToString(groups))
            settings.putString(KEY_EXPERIMENTS, json.encodeToString(experiments))
        }
    }

    /** The experiment variants behind the active values, so exposures after a restart still count. */
    fun loadExperiments(): List<com.mobilebytelabs.remoteconfig.model.ExperimentKey> =
        settings.getStringOrNull(KEY_EXPERIMENTS)?.let { raw ->
            runCatching {
                json.decodeFromString<List<com.mobilebytelabs.remoteconfig.model.ExperimentKey>>(raw)
            }.getOrNull()
        } ?: emptyList()

    fun loadActiveParameters(): JsonObject? = settings.getStringOrNull(KEY_ACTIVE_PARAMS)?.let { raw ->
        runCatching { json.parseToJsonElement(raw) as? JsonObject }.getOrNull()
    }

    fun loadGroups(): Map<String, List<String>> = settings.getStringOrNull(KEY_GROUPS)?.let { raw ->
        runCatching { json.decodeFromString<Map<String, List<String>>>(raw) }.getOrNull()
    } ?: emptyMap()

    /** The realtime channel from the last successful fetch; null clears it (kill switch / realtime off). */
    fun saveRealtime(value: com.mobilebytelabs.remoteconfig.model.RealtimeInfo?) {
        runCatching {
            if (value ==
                null
            ) {
                settings.remove(KEY_REALTIME)
            } else {
                settings.putString(KEY_REALTIME, json.encodeToString(value))
            }
        }
    }

    fun loadRealtime(): com.mobilebytelabs.remoteconfig.model.RealtimeInfo? =
        settings.getStringOrNull(KEY_REALTIME)?.let { raw ->
            runCatching { json.decodeFromString<com.mobilebytelabs.remoteconfig.model.RealtimeInfo>(raw) }.getOrNull()
        }

    fun saveFunctionRegion(value: String?) {
        if (value == null) settings.remove(KEY_REGION) else settings.putString(KEY_REGION, value)
    }

    fun loadFunctionRegion(): String? = settings.getStringOrNull(KEY_REGION)

    fun saveSettings(value: SdkSettings) {
        runCatching { settings.putString(KEY_SETTINGS, json.encodeToString(value)) }
    }

    fun loadSettings(): SdkSettings? = settings.getStringOrNull(KEY_SETTINGS)?.let { raw ->
        runCatching { json.decodeFromString<SdkSettings>(raw) }.getOrNull()
    }

    /** Status of the last fetch attempt, and the time of the last one that reached the network. */
    fun saveFetch(status: String, atMs: Long?) {
        settings.putString(KEY_FETCH_STATUS, status)
        atMs?.let { settings.putLong(KEY_FETCH_AT, it) }
    }

    fun loadFetchStatus(): String? = settings.getStringOrNull(KEY_FETCH_STATUS)

    fun loadFetchAtMs(): Long? = settings.getLongOrNull(KEY_FETCH_AT)

    companion object {
        private const val KEY_LAST_CONFIG = "rc_last_config"
        private const val KEY_FIRST_OPEN = "rc_first_open_ms"
        private const val KEY_ACTIVE_PARAMS = "rc_active_params"
        private const val KEY_GROUPS = "rc_groups"
        private const val KEY_SETTINGS = "rc_settings"
        private const val KEY_REALTIME = "rc_realtime"
        private const val KEY_EXPERIMENTS = "rc_active_experiments"
        private const val KEY_REGION = "rc_function_region"
        private const val KEY_FETCH_STATUS = "rc_last_fetch_status"
        private const val KEY_FETCH_AT = "rc_last_fetch_ms"
        private val json = Json {
            ignoreUnknownKeys = true
            encodeDefaults = true
        }
    }
}
