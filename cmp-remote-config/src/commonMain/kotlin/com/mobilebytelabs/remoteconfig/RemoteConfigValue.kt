package com.mobilebytelabs.remoteconfig

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

/**
 * Where a value came from — Firebase's `ValueSource`, with the same meanings:
 * - [REMOTE]: activated from the server, now or in an earlier session (restored from disk).
 * - [DEFAULT]: the app's bundled default; no server value is active for the key.
 * - [STATIC]: no value anywhere; getters return the type's zero.
 */
enum class ValueSource { STATIC, DEFAULT, REMOTE }

/** Outcome of the most recent [RemoteConfig.fetch]. */
enum class FetchStatus {
    /** This install has never attempted a fetch. */
    NO_FETCH_YET,
    SUCCESS,

    /** The server refused (bad key, package mismatch…) or the network failed. Active values are kept. */
    FAILURE,

    /** Skipped: the server's minimum fetch interval has not elapsed. No request was made. */
    THROTTLED,

    /** Skipped: the app's kill switch is off. No request was made. */
    DISABLED,
}

/**
 * One parameter's value plus its [source]. The `as…` readers never throw: a value of another type
 * reads as the target type's zero, exactly as Firebase's `FirebaseRemoteConfigValue` does.
 */
class RemoteConfigValue(val source: ValueSource, private val raw: JsonElement?) {
    private val prim get() = raw as? JsonPrimitive

    fun asString(): String = when (val p = prim) {
        null -> raw?.toString() ?: ""
        else -> p.content
    }
    fun asBoolean(): Boolean = prim?.booleanOrNull ?: false
    fun asLong(): Long = prim?.longOrNull ?: 0L
    fun asDouble(): Double = prim?.doubleOrNull ?: 0.0
    fun asJson(): JsonObject? = raw as? JsonObject

    override fun toString(): String = "RemoteConfigValue(source=$source, value=${raw ?: "∅"})"
}
