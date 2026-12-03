package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.log.RConfigLogger
import io.ktor.client.HttpClient
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Builds the bundled defaults a consumer compiles into their app.
 *
 * A typed builder rather than asking consumers to construct a `JsonObject`: the defaults are
 * the first thing anyone integrating this library writes, and making that step require
 * kotlinx-serialization's DSL puts a serialization concept in front of a configuration task.
 * It also keeps the declared type visible at the call site, which is where a mismatch with
 * the dashboard's parameter type is cheapest to notice.
 *
 * ```
 * val defaults = remoteConfigDefaults {
 *     boolean("welcome_banner_enabled", false)
 *     long("max_uploads", 5)
 *     string("theme", "light")
 * }
 * ```
 */
fun remoteConfigDefaults(build: RemoteConfigDefaultsBuilder.() -> Unit): JsonObject =
    RemoteConfigDefaultsBuilder().apply(build).build()

class RemoteConfigDefaultsBuilder internal constructor() {
    private val values = mutableMapOf<String, JsonElement>()

    fun string(key: String, value: String) {
        values[key] = JsonPrimitive(value)
    }
    fun boolean(key: String, value: Boolean) {
        values[key] = JsonPrimitive(value)
    }
    fun long(key: String, value: Long) {
        values[key] = JsonPrimitive(value)
    }
    fun double(key: String, value: Double) {
        values[key] = JsonPrimitive(value)
    }

    /** For a `json`-typed parameter, whose shape only the consumer knows. */
    fun json(key: String, value: JsonObject) {
        values[key] = value
    }

    internal fun build(): JsonObject = JsonObject(values.toMap())
}

/**
 * Bundled defaults from a flat JSON object file — `{"theme": "light", "max_uploads": 5}` — the
 * format the dashboard's "Download defaults" and `rconfig defaults pull` produce, so an app can
 * ship exactly what is published. Platform helpers read the file: `defaultsFromAsset` (Android),
 * `defaultsFromBundle` (Apple), `defaultsFromResource` (JVM), `defaultsFromUrl` (JS / wasm).
 *
 * A malformed file or a non-object root returns empty and logs, never throws: a broken defaults
 * file must not stop an app from starting, and the getters still fall back to their own zeros.
 */
fun remoteConfigDefaultsFromJson(text: String): JsonObject =
    runCatching { Json.parseToJsonElement(text) as? JsonObject }.getOrNull()
        ?: JsonObject(emptyMap()).also {
            RConfigLogger.w("RemoteConfigDefaults") { "defaults file is not a JSON object; ignored" }
        }

/**
 * Bundled defaults served from a URL — for web apps, which have no app bundle to read from.
 * Uses the app's own [HttpClient], like every other SDK request. A failed download
 * returns empty (logged): the app still starts, on its getters' zeros.
 */
suspend fun defaultsFromUrl(httpClient: HttpClient, url: String): JsonObject = try {
    remoteConfigDefaultsFromJson(httpClient.get(url).bodyAsText())
} catch (e: kotlin.coroutines.cancellation.CancellationException) {
    throw e // never swallow cancellation — see RemoteConfigService.fetchConfigs
} catch (e: Exception) {
    RConfigLogger.w("RemoteConfigDefaults") { "defaults download failed: ${e::class.simpleName}" }
    JsonObject(emptyMap())
}
