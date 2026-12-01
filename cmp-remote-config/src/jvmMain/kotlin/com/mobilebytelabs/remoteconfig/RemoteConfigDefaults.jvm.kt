package com.mobilebytelabs.remoteconfig

import kotlinx.serialization.json.JsonObject

/** Bundled defaults from a classpath resource (e.g. `src/main/resources/rc_defaults.json`). Missing → empty. */
fun defaultsFromResource(name: String): JsonObject {
    val loader = Thread.currentThread().contextClassLoader ?: RemoteConfig::class.java.classLoader
    val text =
        loader.getResourceAsStream(name)?.bufferedReader()?.use { it.readText() } ?: return JsonObject(emptyMap())
    return remoteConfigDefaultsFromJson(text)
}
