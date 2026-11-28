package com.mobilebytelabs.remoteconfig.java

import java.awt.EventQueue
import java.awt.GraphicsEnvironment

/** The AWT event thread when there is a display (Swing, Compose Desktop); the caller's thread on a headless server. */
internal actual fun runOnMain(block: () -> Unit) {
    if (GraphicsEnvironment.isHeadless() || EventQueue.isDispatchThread()) block() else EventQueue.invokeLater(block)
}
