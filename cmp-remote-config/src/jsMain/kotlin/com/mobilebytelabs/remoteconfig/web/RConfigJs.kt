@file:OptIn(ExperimentalJsExport::class, DelicateCoroutinesApi::class)

package com.mobilebytelabs.remoteconfig.web

import com.mobilebytelabs.remoteconfig.ConfigUpdate
import com.mobilebytelabs.remoteconfig.ConfigUpdateListener
import com.mobilebytelabs.remoteconfig.RConfigCore
import com.mobilebytelabs.remoteconfig.RConfigOptions
import com.mobilebytelabs.remoteconfig.isInline
import com.mobilebytelabs.remoteconfig.model.RemoteConfigItem
import com.mobilebytelabs.remoteconfig.network.ConfigEvent
import com.mobilebytelabs.remoteconfig.network.ConfigFetchResult
import io.ktor.client.HttpClient
import io.ktor.util.date.GMTDate
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.GlobalScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.promise
import kotlin.js.Promise

/**
 * The browser SDK — `import { RConfig, renderTemplates } from "@mobilebytelabs/rconfig"`.
 * Promises instead of suspend, plain arrays instead of Kotlin collections.
 *
 * ```ts
 * const rc = new RConfig("rck_test_…", "com.example.web", "1.0.0", { defaults: { title: "Hi" } })
 * ```
 *
 * @param options optional `{ defaults?, signals?, baseUrl?, platform? }`; defaults and signals
 *   are `{ key: string | number | boolean }`.
 */
@JsExport
class RConfig(publishableKey: String, packageName: String, appVersion: String, options: dynamic = null) {
    internal val core = RConfigCore(
        RConfigOptions(publishableKey, packageName, appVersion).apply {
            val o = options ?: js("({})")
            platform = (o.platform as? String) ?: "web"
            (o.baseUrl as? String)?.let { baseUrl = it }
            defaults = objectToMap(o.defaults)
            signals = objectToMap(o.signals)
        },
        HttpClient(),
    )
    private val rc get() = core.remoteConfig

    /** Resolves true when new values were activated. */
    fun fetchAndActivate(): Promise<Boolean> = GlobalScope.promise { rc.fetchAndActivate() }

    /** Resolves to the fetch status name (`SUCCESS`, `THROTTLED`, …). */
    fun fetch(): Promise<String> = GlobalScope.promise { rc.fetch().name }

    fun activate(): Boolean = rc.activate()

    fun getString(key: String): String = rc.getValue(key).asString()
    fun getBoolean(key: String): Boolean = rc.getValue(key).asBoolean()
    fun getNumber(key: String): Double = rc.getValue(key).asDouble()

    /** `STATIC`, `DEFAULT` or `REMOTE`. */
    fun getSource(key: String): String = rc.getValue(key).source.name
    fun keys(): Array<String> = rc.getAll().keys.sorted().toTypedArray()
    fun lastFetchStatus(): String = rc.lastFetchStatus.name

    /** Called with the changed keys after a publish lands; returns an unsubscribe function. */
    fun onConfigUpdate(callback: (updatedKeys: Array<String>) -> Unit): () -> Unit {
        val reg = rc.addOnConfigUpdateListener(object : ConfigUpdateListener {
            override fun onUpdate(update: ConfigUpdate) = callback(update.updatedKeys.toTypedArray())
        })
        return { reg.remove() }
    }

    fun logEvent(name: String, params: dynamic = null) {
        @Suppress("UNCHECKED_CAST")
        rc.logEvent(name, objectToMap(params).filterValues { it != null } as Map<String, Any>)
    }

    /** Send queued analytics now — call on `visibilitychange` → hidden. */
    fun flushEvents(): Promise<Boolean> = GlobalScope.promise {
        rc.flushEvents()
        true
    }

    fun setCustomSignals(signals: dynamic) = core.signals.set(objectToMap(signals))

    // ── templates (used by renderTemplates) ─────────────────────────────────────────
    internal var delivered: List<RemoteConfigItem> = emptyList()
    private val uiEvents = core.store.eventQueue(
        clock = { GMTDate().timestamp },
        post = { core.service.sendEvents(it, core.deviceId) },
        backoffBaseSeconds = { rc.settings.backoffBaseSeconds },
        key = "rc_web_ui_event_queue",
    )

    internal suspend fun fetchTemplates(screen: String?): Boolean = when (val r = core.service.fetchConfigs(screen)) {
        is ConfigFetchResult.Success -> {
            delivered = r.envelope.configs
            true
        }

        else -> false
    }

    /** The template the device-side rules (caps, dismissals, cooldown) let through, highest priority first. */
    internal fun winner(): RemoteConfigItem? =
        // Inline items (native ads) have no overlay form: drawn here they would be a modal.
        core.evaluator.evaluate(delivered.filterNot { it.isInline })

    internal fun report(item: RemoteConfigItem, type: String) {
        val now = GMTDate().timestamp
        when (type) {
            "impression" -> core.store.incrementImpressions(item.id, now)
            "dismiss" -> core.store.markDismissed(item.id, item.version)
        }
        GlobalScope.launch {
            uiEvents.enqueue(
                ConfigEvent(eventId = "${item.id}-$type-$now", configId = item.id, type = type, at = isoNow()),
            )
            uiEvents.flush(force = true)
        }
    }
}

private fun isoNow(): String = js("new Date().toISOString()") as String

internal fun objectToMap(obj: dynamic): Map<String, Any?> {
    if (obj == null || obj == undefined) return emptyMap()
    val keys = js("Object.keys")(obj).unsafeCast<Array<String>>()
    return keys.associateWith { k -> obj[k] as Any? }
}
