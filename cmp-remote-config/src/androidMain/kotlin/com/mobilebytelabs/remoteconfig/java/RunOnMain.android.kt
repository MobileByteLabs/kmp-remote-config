package com.mobilebytelabs.remoteconfig.java

import android.os.Handler
import android.os.Looper

private val main by lazy { Handler(Looper.getMainLooper()) }

internal actual fun runOnMain(block: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) block() else main.post(block)
}
