package com.mobilebytelabs.remoteconfig.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import com.mobilebytelabs.remoteconfig.RConfigCore
import com.mobilebytelabs.remoteconfig.RemoteConfig
import com.mobilebytelabs.remoteconfig.model.ActionType

/**
 * [RemoteConfigHost] for apps that did not install the Koin `remoteConfig { }` module — the Java,
 * Swing and Swift skins. Renders every delivered template from the same [RConfigCore] those skins
 * read parameters from, so one key, one device id and one store serve both.
 */
@Composable
fun RConfigTemplateHost(
    core: RConfigCore = RemoteConfig.core,
    onAction: ((actionType: ActionType, actionValue: String?) -> Unit)? = null,
    /**
     * True while a template is on screen. A host embedded as a full-size overlay (SwiftUI, UIKit)
     * uses it to take touches only then — otherwise an empty overlay would swallow every tap.
     */
    onShowingChange: ((Boolean) -> Unit)? = null,
) {
    val viewModel = remember(core) {
        RemoteConfigViewModel(core.service, core.evaluator, core.store, core.deviceIdProvider)
    }
    if (onShowingChange != null) {
        val owner by viewModel.surfaceOwner.collectAsState()
        LaunchedEffect(owner != null) { onShowingChange(owner != null) }
    }
    RemoteConfigHost(viewModel = viewModel, onAction = onAction)
}
