package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.local.RemoteConfigLocalStore
import com.mobilebytelabs.remoteconfig.model.RemoteConfigItem
import com.russhwolf.settings.MapSettings
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class NativeAdsTest {

    private val store = RemoteConfigLocalStore(MapSettings())
    private val evaluator = RemoteConfigEvaluator(store)

    private fun ad(
        id: String,
        priority: Int = 0,
        display: String = INLINE_DISPLAY,
        template: String = NATIVE_AD_TEMPLATE,
        cooldown: Int = 0,
    ) = RemoteConfigItem(
        id = id,
        template = template,
        display = display,
        priority = priority,
        maxImpressions = 0,
        cooldownHours = cooldown,
    )

    @Test
    fun only_inline_native_ads_are_candidates_and_priority_wins() {
        val picked = pickNativeAd(
            listOf(
                ad("dialog", priority = 9, display = "dialog"),
                ad("promo", priority = 8, template = "promo_offer"),
                ad("low", 1),
                ad("high", 5),
            ),
            emptySet(),
            null,
            evaluator,
        )
        assertEquals("high", picked?.id)
    }

    @Test
    fun a_dismissed_or_suppressed_ad_is_not_shown() {
        store.markDismissed("a")
        assertNull(pickNativeAd(listOf(ad("a"), ad("b")), setOf("b"), null, evaluator))
    }

    @Test
    fun the_ad_on_screen_stays_while_delivered_even_after_its_cooldown_starts() {
        val shown = ad("a", cooldown = 24)
        store.incrementImpressions("a", 1_000L) // its first impression starts the cooldown
        assertEquals("a", pickNativeAd(listOf(shown, ad("b", priority = 9)), emptySet(), shown, evaluator)?.id)
        // Unpublished: the slot moves on.
        assertEquals("b", pickNativeAd(listOf(ad("b", priority = 9)), emptySet(), shown, evaluator)?.id)
    }

    @Test
    fun an_unknown_format_falls_back_to_card() {
        assertEquals(NativeAdFormat.BANNER, NativeAdFormat.from("banner"))
        assertEquals(NativeAdFormat.CARD, NativeAdFormat.from("carousel"))
        assertEquals(NativeAdFormat.CARD, NativeAdFormat.from(null))
    }

    @Test
    fun each_format_allows_its_own_sizes_and_defaults_to_how_it_rendered_before_sizes_existed() {
        assertEquals(NativeAdSize.STANDARD, NativeAdFormat.BANNER.size(null))
        assertEquals(NativeAdSize.MEDIUM, NativeAdFormat.COMPACT.size(null))
        assertEquals(NativeAdSize.LARGE, NativeAdFormat.CARD.size(null))
        assertEquals(NativeAdSize.LANDSCAPE, NativeAdFormat.MEDIA.size(null))
        assertEquals(NativeAdSize.LEADERBOARD, NativeAdFormat.BANNER.size("leaderboard"))
        assertEquals(NativeAdSize.MEDIUM, NativeAdFormat.CARD.size("medium"))
        // A size another format owns falls back rather than drawing something undesigned.
        assertEquals(NativeAdSize.STANDARD, NativeAdFormat.BANNER.size("square"))
        assertEquals(NativeAdSize.LANDSCAPE, NativeAdFormat.MEDIA.size("leaderboard"))
    }
}
