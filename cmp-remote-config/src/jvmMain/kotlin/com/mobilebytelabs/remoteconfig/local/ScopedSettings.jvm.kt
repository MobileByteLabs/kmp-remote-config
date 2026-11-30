package com.mobilebytelabs.remoteconfig.local

import com.russhwolf.settings.PreferencesSettings
import com.russhwolf.settings.Settings
import java.util.prefs.Preferences

/** One `Preferences` node per app — the user root is shared by every JVM program on the machine. */
internal actual fun scopedSettings(packageName: String): Settings = PreferencesSettings(
    Preferences.userRoot().node(
        "com.mobilebytelabs.remoteconfig/" + packageName.take(80).ifBlank {
            "default"
        },
    ),
)
