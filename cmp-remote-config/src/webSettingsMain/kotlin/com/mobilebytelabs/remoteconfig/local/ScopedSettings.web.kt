package com.mobilebytelabs.remoteconfig.local

import com.russhwolf.settings.Settings

/** Already scoped (the origin's storage) or already private (process memory). */
internal actual fun scopedSettings(packageName: String): Settings = defaultSettings()
