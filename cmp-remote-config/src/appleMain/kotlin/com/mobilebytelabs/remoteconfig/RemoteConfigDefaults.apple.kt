package com.mobilebytelabs.remoteconfig

import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.serialization.json.JsonObject
import platform.Foundation.NSBundle
import platform.Foundation.NSString
import platform.Foundation.NSUTF8StringEncoding
import platform.Foundation.stringWithContentsOfFile

/** Bundled defaults from the main bundle (e.g. `rc_defaults.json` added to the app target). Missing → empty. */
@OptIn(ExperimentalForeignApi::class)
fun defaultsFromBundle(name: String, extension: String = "json"): JsonObject {
    val path = NSBundle.mainBundle.pathForResource(name, extension) ?: return JsonObject(emptyMap())
    val text = NSString.stringWithContentsOfFile(path, NSUTF8StringEncoding, null) ?: return JsonObject(emptyMap())
    return remoteConfigDefaultsFromJson(text)
}
