package com.mobilebytelabs.remoteconfig.views

import android.content.Context
import android.view.View
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.platform.ComposeView
import com.mobilebytelabs.remoteconfig.NativeAdSize
import com.mobilebytelabs.remoteconfig.RConfigCore
import com.mobilebytelabs.remoteconfig.RemoteConfig
import com.mobilebytelabs.remoteconfig.java.RConfig
import com.mobilebytelabs.remoteconfig.ui.RConfigNativeAd
import com.mobilebytelabs.remoteconfig.ui.RConfigTemplateHost

/**
 * Templates for a View-based (XML) app: add the returned view to any layout. Typed as a plain
 * [View] so a Java app needs no Compose on its compile classpath.
 */
object RConfigViews {
    @JvmStatic
    fun templateHost(context: Context, rc: RConfig): View = templateHost(context, rc.core)

    /** For a Kotlin app; renders from the shared instance unless given another core. */
    fun templateHost(context: Context, core: RConfigCore = RemoteConfig.core): View =
        ComposeView(context).apply { setContent { RConfigTemplateHost(core) } }

    /**
     * A native ad slot for a View layout: add it where the ad belongs (`wrap_content` height). It
     * shows the `native_ad` targeted at [placement], or takes no space when none applies.
     */
    @JvmStatic
    @JvmOverloads
    fun nativeAd(
        context: Context,
        placement: String,
        size: NativeAdSize? = null,
        core: RConfigCore = RemoteConfig.core,
    ): View = ComposeView(context).apply {
        setContent { MaterialTheme { RConfigNativeAd(placement, size = size, core = core) } }
    }
}
