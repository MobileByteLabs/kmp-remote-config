package com.mobilebytelabs.remoteconfig.ui.log

import android.util.Log

/** Real logcat levels and tags, so `adb logcat -s RemoteConfig` and level filters work. */
internal actual fun platformLog(level: LogLevel, tag: String, message: String) {
    when (level) {
        LogLevel.DEBUG -> Log.d(tag, message)
        LogLevel.INFO -> Log.i(tag, message)
        LogLevel.WARN -> Log.w(tag, message)
        LogLevel.ERROR -> Log.e(tag, message)
    }
}
