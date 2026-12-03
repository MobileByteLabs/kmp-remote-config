package com.mobilebytelabs.remoteconfig.ui.log

/** Console, with the level carried in the line prefix: `W/RemoteConfig: …`. */
internal actual fun platformLog(level: LogLevel, tag: String, message: String) {
    println("${level.name.first()}/$tag: $message")
}
