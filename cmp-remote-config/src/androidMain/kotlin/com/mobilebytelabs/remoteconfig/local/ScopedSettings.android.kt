package com.mobilebytelabs.remoteconfig.local

import com.russhwolf.settings.Settings

/** The platform store is already private to the app. */
internal actual fun scopedSettings(packageName: String): Settings = defaultSettings()
