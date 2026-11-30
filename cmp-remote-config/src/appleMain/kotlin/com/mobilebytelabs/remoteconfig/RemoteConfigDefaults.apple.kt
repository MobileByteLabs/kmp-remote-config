package com.mobilebytelabs.remoteconfig

import kotlinx.cinterop.ByteVar
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.allocArray
import kotlinx.cinterop.get
import kotlinx.cinterop.memScoped
import kotlinx.serialization.json.JsonObject
import platform.Foundation.NSBundle
import platform.posix.fclose
import platform.posix.fgets
import platform.posix.fopen

/** Bundled defaults from the main bundle (e.g. `rc_defaults.json` added to the app target). Missing → empty. */
fun defaultsFromBundle(name: String, extension: String = "json"): JsonObject {
    val path = NSBundle.mainBundle.pathForResource(name, extension) ?: return JsonObject(emptyMap())
    val text = readUtf8File(path) ?: return JsonObject(emptyMap())
    return remoteConfigDefaultsFromJson(text)
}

/**
 * The file's bytes decoded as UTF-8, or null when it cannot be opened.
 *
 * C stdio rather than Foundation, deliberately: every Foundation call that reads a file as a string
 * takes an NSStringEncoding or an NSUInteger length, whose width differs on watchosArm64 (32-bit
 * pointers) from the other Apple targets — and shared appleMain code may not use such types (the
 * commonized metadata compile that `assemble` and publishing run refuses them). fgets takes an Int.
 * Bytes are decoded once at the end so a multi-byte character split across reads stays intact.
 */
@OptIn(ExperimentalForeignApi::class)
internal fun readUtf8File(path: String): String? {
    val file = fopen(path, "r") ?: return null
    try {
        val bytes = ArrayList<Byte>()
        memScoped {
            val size = 4096
            val buf = allocArray<ByteVar>(size)
            while (fgets(buf, size, file) != null) {
                var i = 0
                while (i < size && buf[i] != 0.toByte()) bytes += buf[i++]
            }
        }
        return bytes.toByteArray().decodeToString()
    } finally {
        fclose(file)
    }
}
