package com.mobilebytelabs.remoteconfig

import android.content.Context
import kotlinx.serialization.json.JsonObject

/** Bundled defaults from `src/main/assets/<name>` (e.g. `rc_defaults.json`). Missing file → empty. */
fun defaultsFromAsset(context: Context, name: String): JsonObject =
    runCatching { context.assets.open(name).bufferedReader().use { it.readText() } }
        .map(::remoteConfigDefaultsFromJson)
        .getOrElse { JsonObject(emptyMap()) }
