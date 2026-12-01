package com.mobilebytelabs.remoteconfig.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import com.mobilebytelabs.remoteconfig.RemoteConfig
import com.mobilebytelabs.remoteconfig.booleanFlow
import com.mobilebytelabs.remoteconfig.doubleFlow
import com.mobilebytelabs.remoteconfig.longFlow
import com.mobilebytelabs.remoteconfig.stringFlow

/**
 * A parameter as Compose state: the active value now, recomposing when an activation changes it.
 *
 * ```
 * val title by remoteConfig.collectStringAsState("welcome_message")
 * ```
 */
@Composable
fun RemoteConfig.collectStringAsState(key: String): State<String> =
    remember(this, key) { stringFlow(key) }.collectAsState(getValue(key).asString())

@Composable
fun RemoteConfig.collectBooleanAsState(key: String): State<Boolean> =
    remember(this, key) { booleanFlow(key) }.collectAsState(getValue(key).asBoolean())

@Composable
fun RemoteConfig.collectLongAsState(key: String): State<Long> =
    remember(this, key) { longFlow(key) }.collectAsState(getValue(key).asLong())

@Composable
fun RemoteConfig.collectDoubleAsState(key: String): State<Double> =
    remember(this, key) { doubleFlow(key) }.collectAsState(getValue(key).asDouble())
