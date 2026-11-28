package com.mobilebytelabs.remoteconfig.views

import androidx.compose.ui.awt.ComposePanel
import com.mobilebytelabs.remoteconfig.RConfigCore
import com.mobilebytelabs.remoteconfig.RemoteConfig
import com.mobilebytelabs.remoteconfig.java.RConfig
import com.mobilebytelabs.remoteconfig.ui.RConfigTemplateHost
import javax.swing.JComponent

/** Templates for a Swing app: add the returned component to any container (a ComposePanel inside). */
object RConfigSwing {
    @JvmStatic
    fun templatePanel(rc: RConfig): JComponent =
        templatePanel(rc.core)

    /** For a Kotlin app; renders from the shared instance unless given another core. */
    fun templatePanel(core: RConfigCore = RemoteConfig.core): JComponent =
        ComposePanel().apply { setContent { RConfigTemplateHost(core) } }
}
