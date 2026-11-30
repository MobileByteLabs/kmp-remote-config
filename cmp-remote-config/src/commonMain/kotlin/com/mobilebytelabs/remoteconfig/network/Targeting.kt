/*
 * Copyright 2026 MobileByteLabs
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 */
package com.mobilebytelabs.remoteconfig.network

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.concurrent.Volatile
import kotlin.io.encoding.Base64
import kotlin.io.encoding.ExperimentalEncodingApi

/**
 * App-defined targeting attributes — Firebase's "custom signals". A condition in the dashboard can
 * match on them (`tier eq pro`, `level gte 10`), evaluated server-side; nothing about the values is
 * stored by the server.
 *
 * Values may be String, Number or Boolean; anything else is sent as its `toString()`. Passing null
 * for a key removes it. The set replaces nothing it does not name, so separate features can each
 * own their own keys.
 */
public class CustomSignals {
    @Volatile private var values: Map<String, Any?> = emptyMap()

    public fun set(signals: Map<String, Any?>) {
        val next = values.toMutableMap()
        for ((k, v) in signals) if (v == null) next.remove(k) else next[k] = v
        values = next
    }

    public fun clear() {
        values = emptyMap()
    }

    public fun snapshot(): Map<String, Any?> = values
}

internal const val SIGNALS_MAX_KEYS = 20
internal const val SIGNALS_MAX_BYTES = 1024

private fun toJson(v: Any?): JsonElement = when (v) {
    null -> JsonNull
    is Boolean -> JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    else -> JsonPrimitive(v.toString())
}

/**
 * The 027 targeting headers. Unknown values are omitted rather than sent blank — the server reads
 * an absent header as "unknown", which fails a condition closed instead of matching it wrongly.
 *
 * Signals are capped exactly as the server caps them (≤ 20 keys, ≤ 1 KB of JSON). Keys are taken in
 * sorted order until a cap is hit, so the same input always produces the same header and an edge
 * cache never sees two answers for one device state. The server would discard an oversized header
 * entirely; trimming here keeps the keys that fit.
 */
@OptIn(ExperimentalEncodingApi::class)
internal fun targetingHeaders(
    buildNumber: String?,
    osVersion: String?,
    locale: String?,
    region: String?,
    firstOpenMs: Long?,
    signals: Map<String, Any?>,
): Map<String, String> = buildMap {
    buildNumber?.takeIf { it.isNotBlank() }?.let { put("X-RC-Build", it.trim()) }
    osVersion?.takeIf { it.isNotBlank() }?.let { put("X-RC-OS-Version", it.trim()) }
    locale?.takeIf { it.isNotBlank() }?.let { put("X-RC-Locale", it.trim()) }
    region?.trim()?.takeIf { it.length == 2 && it.all(Char::isLetter) }?.let { put("X-RC-Country", it.uppercase()) }
    firstOpenMs?.takeIf { it > 0 }?.let { put("X-RC-First-Open", it.toString()) }

    if (signals.isNotEmpty()) {
        val kept = LinkedHashMap<String, JsonElement>()
        for (key in signals.keys.sorted()) {
            if (kept.size == SIGNALS_MAX_KEYS) break
            kept[key] = toJson(signals[key])
            if (JsonObject(kept).toString().encodeToByteArray().size > SIGNALS_MAX_BYTES) {
                kept.remove(key)
                break
            }
        }
        if (kept.isNotEmpty()) {
            val json = JsonObject(kept).toString().encodeToByteArray()
            put("X-RC-Signals", Base64.UrlSafe.withPadding(Base64.PaddingOption.ABSENT).encode(json))
        }
    }
}
