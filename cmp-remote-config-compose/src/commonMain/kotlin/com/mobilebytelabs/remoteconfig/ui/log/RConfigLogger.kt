package com.mobilebytelabs.remoteconfig.ui.log

/**
 * The SDK's own logger. It replaced kermit in 5.0.4: a library that calls a logging library
 * ties every host app to the version it was compiled against, and kermit 2.1.0 moved the
 * methods 5.0.3 called (`RConfigLogger.Companion.e$default`), which crashed apps that resolved 2.1.0.
 * Internal on purpose, so nothing here is part of the public API or of a host's classpath.
 */
internal object RConfigLogger {
    inline fun d(tag: String, message: () -> String) = platformLog(LogLevel.DEBUG, tag, message())
    inline fun i(tag: String, message: () -> String) = platformLog(LogLevel.INFO, tag, message())
    inline fun w(tag: String, message: () -> String) = platformLog(LogLevel.WARN, tag, message())
    inline fun e(tag: String, message: () -> String) = platformLog(LogLevel.ERROR, tag, message())
}

internal enum class LogLevel { DEBUG, INFO, WARN, ERROR }

/** Where a log line goes on this platform: logcat on Android, the console everywhere else. */
internal expect fun platformLog(level: LogLevel, tag: String, message: String)
