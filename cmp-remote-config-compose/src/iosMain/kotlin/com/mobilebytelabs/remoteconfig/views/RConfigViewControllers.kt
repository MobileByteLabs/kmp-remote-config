package com.mobilebytelabs.remoteconfig.views

import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.window.ComposeUIViewController
import com.mobilebytelabs.remoteconfig.apple.RConfigApple
import com.mobilebytelabs.remoteconfig.ui.RConfigTemplateHost
import platform.UIKit.UIColor
import platform.UIKit.UIViewController

/** Templates for a UIKit / SwiftUI app: present or embed the returned controller. */
object RConfigViewControllers {
    // The strict plist check would CRASH a host app that lacks CADisableMinimumFrameDurationOnPhone —
    // a frame-rate preference, not something an embedded template overlay may veto (found on the
    // simulator). Apps that want 120 Hz still add the key themselves.
    //
    // Transparent (`opaque = false`, clear background) so the app shows through around a dialog or
    // banner; [onShowingChange] tells the host when to let touches reach this layer at all.
    @OptIn(ExperimentalComposeUiApi::class) // for the `opaque` flag
    fun templateHost(rc: RConfigApple, onShowingChange: (Boolean) -> Unit): UIViewController =
        ComposeUIViewController(configure = {
            enforceStrictPlistSanityCheck = false
            opaque = false
        }) { RConfigTemplateHost(rc.core, onShowingChange = onShowingChange) }.apply {
            view.backgroundColor = UIColor.clearColor
            view.opaque = false
        }

    fun templateHost(rc: RConfigApple): UIViewController = templateHost(rc) {}
}
