package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.model.RemoteConfigEnvelope
import com.mobilebytelabs.remoteconfig.model.SdkSettings
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

/**
 * Reads typed parameter values.
 *
 * Two sources, in order: the values the server resolved for this device, then the IN-APP
 * DEFAULTS the host app compiled in. The defaults are not a nicety — on a first launch with
 * no network there is no server value for anything, and a getter that returned null or false
 * there would leave every flag-gated feature silently off for every new install until a fetch
 * landed. Firebase makes the same choice for the same reason.
 *
 * Nothing here throws. A type mismatch between what the dashboard holds and what the app asks
 * for is an operator mistake or a parameter whose type changed between releases; crashing a
 * host app over a config value is never the right trade, so a mismatch falls back exactly as
 * an absent key does.
 */
class RemoteConfigClient(private val defaults: JsonObject = JsonObject(emptyMap())) {
    private var served: JsonObject = JsonObject(emptyMap())
    private var cached: JsonObject = JsonObject(emptyMap())
    private var settings: SdkSettings = SdkSettings()
    private var pending: RemoteConfigEnvelope? = null
    private var groups: Map<String, List<String>> = emptyMap()
    private var experiments: List<com.mobilebytelabs.remoteconfig.model.ExperimentKey> = emptyList()

    /**
     * Take the parameters and settings from a successful fetch AND apply them now.
     *
     * The Compose host and sample-headless use this one-step path. Apps that want Firebase's
     * fetch-then-activate split use [RemoteConfig], which calls [stage] and [activate] separately.
     */
    fun accept(envelope: RemoteConfigEnvelope) {
        stage(envelope)
        activate()
    }

    /**
     * Hold a fetched envelope without changing what getters return. Settings apply immediately —
     * the kill switch and fetch interval govern the SDK itself, not the values an app reads.
     */
    fun stage(envelope: RemoteConfigEnvelope) {
        pending = envelope
        settings = envelope.settings
    }

    /**
     * Make the staged parameters the active ones. Returns false when nothing was staged or the
     * staged values equal the active ones, so an app can skip re-rendering.
     */
    fun activate(): Boolean {
        val next = pending ?: return false
        pending = null
        val changed = next.parameters != served || next.parameterGroups != groups || next.experimentKeys != experiments
        served = next.parameters
        groups = next.parameterGroups
        experiments = next.experimentKeys
        return changed
    }

    /**
     * Keys whose fetched-but-not-activated value differs from the active one — what a real-time
     * update reports. Empty when nothing is staged.
     */
    fun pendingChangedKeys(): Set<String> {
        val next = pending?.parameters ?: return emptySet()
        return (next.keys + served.keys).filterTo(mutableSetOf()) { next[it] != served[it] }
    }

    /** The active parameters and groups, for persisting. */
    internal fun activeParameters(): JsonObject = served
    internal fun activeGroups(): Map<String, List<String>> = groups
    internal fun activeExperiments(): List<com.mobilebytelabs.remoteconfig.model.ExperimentKey> = experiments
    internal fun acceptCachedExperiments(restored: List<com.mobilebytelabs.remoteconfig.model.ExperimentKey>) {
        experiments = restored
    }

    /** Restore previously activated groups from disk at startup. */
    internal fun acceptCachedGroups(restored: Map<String, List<String>>) {
        groups = restored
    }

    /**
     * The value for [key] from the first source that holds it — active, then restored-from-disk,
     * then bundled default — with that source. Unlike the typed getters this does not skip a value
     * of the "wrong" type: it reports what the key IS, and the caller picks how to read it.
     */
    fun valueOf(key: String): RemoteConfigValue = when {
        key in served -> RemoteConfigValue(ValueSource.REMOTE, served[key])
        key in cached -> RemoteConfigValue(ValueSource.REMOTE, cached[key])
        key in defaults -> RemoteConfigValue(ValueSource.DEFAULT, defaults[key])
        else -> RemoteConfigValue(ValueSource.STATIC, null)
    }

    /** Every known key, or only [group]'s keys when given. */
    fun getAll(group: String? = null): Map<String, RemoteConfigValue> {
        val keys = if (group != null) {
            groups[group].orEmpty().toSet()
        } else {
            served.keys + cached.keys + defaults.keys
        }
        return keys.associateWith(::valueOf)
    }

    /**
     * Restore settings from the local cache at startup, BEFORE the first fetch.
     *
     * This is what makes the kill switch real. An operator flips `enabled = false` precisely
     * when the SDK is misbehaving or the server is struggling — the moment a fetch is least
     * likely to succeed. A switch the client can only learn by fetching is decoration.
     */
    fun acceptSettings(restored: SdkSettings) {
        settings = restored
    }

    /**
     * Restore the last successfully fetched parameters from disk at startup.
     *
     * Sits BETWEEN the server and the bundled defaults. Without this layer, any offline launch
     * after the first would silently revert the user to shipping-day behaviour the moment
     * wifi dropped — a flag turned on weeks ago would appear to turn itself off.
     */
    fun acceptCached(restored: JsonObject) {
        cached = restored
    }

    /** The effective settings: whatever was last served or restored from cache. */
    fun settings(): SdkSettings = settings

    /**
     * Whether to fetch now.
     *
     * Order matters: the kill switch is checked FIRST, so a disabled app makes no request
     * regardless of how long it has been. A null [lastFetchAtMs] means this install has never
     * fetched — the interval has nothing to measure from, and waiting an hour before the first
     * fetch would make a cold install useless.
     */
    fun shouldFetch(lastFetchAtMs: Long?, nowMs: Long, minimumIntervalSeconds: Long? = null): Boolean {
        if (!settings.enabled) return false
        return intervalElapsed(lastFetchAtMs, nowMs, minimumIntervalSeconds)
    }

    /**
     * Whether the server's interval has passed, kill switch aside. [RemoteConfig] uses it for the one
     * check-in per interval a DISABLED install still makes — without it, an install the server
     * turned off could never learn it was turned back on.
     */
    internal fun intervalElapsed(lastFetchAtMs: Long?, nowMs: Long, minimumIntervalSeconds: Long? = null): Boolean {
        if (lastFetchAtMs == null) return true
        // A caller may SHORTEN the server's interval (Firebase's fetch(minimumFetchIntervalInSeconds),
        // for development builds), but never below the SDK floor — the server's rate limit is the
        // backstop, and the floor keeps one tight loop from spending an app's whole budget.
        val wanted = minimumIntervalSeconds?.coerceAtMost(settings.fetchIntervalSeconds.toLong())
            ?: settings.fetchIntervalSeconds.toLong()
        val effective = maxOf(wanted, SdkSettings.MIN_FETCH_INTERVAL_SECONDS.toLong())
        return nowMs - lastFetchAtMs >= effective * 1000L
    }

    /**
     * Resolve a key through server → default, trying the NEXT source when one holds a value
     * of the wrong shape. Reading `theme` as a boolean must not return null merely because
     * the server has a string for it, when the app shipped a boolean default.
     */
    private fun <T> read(key: String, extract: (JsonPrimitive) -> T?): T? {
        for (source in listOf(served, cached, defaults)) {
            val prim = source[key] as? JsonPrimitive ?: continue
            extract(prim)?.let { return it }
        }
        return null
    }

    fun getString(key: String): String? = read(key) { if (it.isString) it.content else null }

    fun getBoolean(key: String): Boolean? = read(key) { it.booleanOrNull }

    fun getLong(key: String): Long? = read(key) { it.longOrNull }

    fun getDouble(key: String): Double? = read(key) { it.doubleOrNull }

    /** Objects and arrays are returned whole — the caller knows their own shape. */
    fun getJson(key: String): JsonObject? = (served[key] as? JsonObject)
        ?: (cached[key] as? JsonObject)
        ?: (defaults[key] as? JsonObject)
}
