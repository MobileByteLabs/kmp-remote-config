package com.mobilebytelabs.remoteconfig.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runComposeUiTest
import androidx.compose.ui.unit.dp
import com.mobilebytelabs.remoteconfig.NATIVE_AD_TEMPLATE
import com.mobilebytelabs.remoteconfig.NativeAdFormat
import com.mobilebytelabs.remoteconfig.model.RemoteConfigItem
import io.github.takahirom.roborazzi.captureRoboImage
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlin.test.Test

/**
 * Every native ad format at every size it allows — one golden each. Images
 * are network URLs that a test cannot load, so their areas render as the placeholder: these pin
 * layout, hierarchy and sizing, not artwork.
 */
@OptIn(ExperimentalTestApi::class)
class NativeAdGoldenTest {

    private fun ad(format: NativeAdFormat, size: String) = RemoteConfigItem(
        id = "golden-ad-${format.value}-$size",
        template = NATIVE_AD_TEMPLATE,
        display = "inline",
        payload = Json.decodeFromString<JsonObject>(
            """{"format":"${format.value}","size":"$size","headline":"Go ad-free with Pro",
               "body":"No ads, unlimited uploads and priority support — first month free.",
               "image_url":"https://example.com/hero.jpg","icon_url":"https://example.com/icon.png",
               "cta_label":"Upgrade","sponsored_label":"Ad","advertiser":"rconfig","accent_color":"#6750A4"}""",
        ),
    )

    /** A leaderboard is a tablet unit; everything else is captured at phone width. */
    private fun width(size: String) = if (size == "leaderboard") 800.dp else 392.dp

    @Test
    fun every_format_at_every_size() {
        for (format in NativeAdFormat.entries) {
            for (size in format.sizes) {
                runComposeUiTest {
                    setContent {
                        MaterialTheme(colorScheme = lightColorScheme()) {
                            Surface {
                                Box(Modifier.width(width(size.value)).padding(16.dp)) {
                                    RConfigNativeAdContent(ad(format, size.value))
                                }
                            }
                        }
                    }
                    onRoot().captureRoboImage("src/jvmTest/roborazzi/native_ad_${format.value}_${size.value}.png")
                }
            }
        }
    }
}
