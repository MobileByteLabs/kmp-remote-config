package com.mobilebytelabs.remoteconfig.ui.log

/**
 * The SDK's own logger. It replaced kermit in 5.0.4: a library that calls a logging library
 * ties every host app to the version it was compiled against, and kermit 2.1.0 moved the
 * methods 5.0.3 called (`Logger.Companion.e$default`), which crashed apps that resolved 2.1.0.
 * Internal on purpose, so nothing here is part of the public API or of a host's classpath.
 */
internal object Logger {
    inline fun d(tag: String, message: () -> String) = write("D", tag, message())
    inline fun i(tag: String, message: () -> String) = write("I", tag, message())
    inline fun w(tag: String, message: () -> String) = write("W", tag, message())
    inline fun e(tag: String, message: () -> String) = write("E", tag, message())

    // ponytail: println, so no per-platform sink and no levels in logcat; add expect/actual
    // sinks or a host-supplied writer when someone needs to filter or capture SDK logs.
    fun write(level: String, tag: String, message: String) = println("$level/$tag: $message")
}
