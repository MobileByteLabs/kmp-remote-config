package com.mobilebytelabs.remoteconfig.views

import android.content.Context
import android.view.View
import androidx.compose.ui.platform.ComposeView
import com.mobilebytelabs.remoteconfig.RConfigCore
import com.mobilebytelabs.remoteconfig.RemoteConfig
import com.mobilebytelabs.remoteconfig.java.RConfig
import com.mobilebytelabs.remoteconfig.ui.RConfigTemplateHost

/**
 * Templates for a View-based (XML) app: add the returned view to any layout. Typed as a plain
 * [View] so a Java app needs no Compose on its compile classpath.
 */
object RConfigViews {
    @JvmStatic
    fun templateHost(context: Context, rc: RConfig): View =
        templateHost(context, rc.core)

    /** For a Kotlin app; renders from the shared instance unless given another core. */
    fun templateHost(context: Context, core: RConfigCore = RemoteConfig.core): View =
        ComposeView(context).apply { setContent { RConfigTemplateHost(core) } }
}
