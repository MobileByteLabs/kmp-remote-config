package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.model.RemoteConfigItem

/** The template a native ad is authored with. */
const val NATIVE_AD_TEMPLATE: String = "native_ad"

/**
 * A config shown in a slot the app placed in its layout (a native ad), never as an overlay. The
 * overlay hosts skip these; `RConfigNativeAd(placement)` is the only thing that draws them.
 */
const val INLINE_DISPLAY: String = "inline"

val RemoteConfigItem.isInline: Boolean get() = display == INLINE_DISPLAY

/**
 * How big a native ad is drawn. Each [NativeAdFormat] allows its own set ([NativeAdFormat.sizes]);
 * the sizes follow familiar ad units so a slot can be planned like one.
 */
enum class NativeAdSize(val value: String) {
    /** Banner: one line, ~56dp — the classic 320×50 strip. */
    STANDARD("standard"),

    /** Banner ~100dp (320×100) with a line of body · compact/card: the roomiest variant. */
    LARGE("large"),

    /** Banner edge to edge with square corners — under a toolbar or above a bottom bar. */
    FULL_WIDTH("full_width"),

    /** Banner 728×90 for tablets and desktop, centred. */
    LEADERBOARD("leaderboard"),

    /** Compact: icon + headline · card: thumbnail beside the text. */
    SMALL("small"),

    /** Compact: icon, headline, body · card: the 300×250 medium rectangle. */
    MEDIUM("medium"),

    /** Media 1:1. */
    SQUARE("square"),

    /** Media 4:3. */
    LANDSCAPE("landscape"),

    /** Media 16:9. */
    WIDE("wide"),

    /** Media 4:5. */
    PORTRAIT("portrait"),
}

/** How a native ad is laid out; chosen per ad in the dashboard (`format` in the payload). */
enum class NativeAdFormat(val value: String, val sizes: List<NativeAdSize>) {
    /** A strip: icon, headline, call to action — between sections or above a bottom bar. */
    BANNER(
        "banner",
        listOf(NativeAdSize.STANDARD, NativeAdSize.LARGE, NativeAdSize.FULL_WIDTH, NativeAdSize.LEADERBOARD),
    ),

    /** A list row: icon, headline and body — sits among feed or settings rows. */
    COMPACT("compact", listOf(NativeAdSize.MEDIUM, NativeAdSize.SMALL, NativeAdSize.LARGE)),

    /** Image and text with a call to action. */
    CARD("card", listOf(NativeAdSize.LARGE, NativeAdSize.SMALL, NativeAdSize.MEDIUM)),

    /** A large image with the headline over it — a hero slot. */
    MEDIA("media", listOf(NativeAdSize.LANDSCAPE, NativeAdSize.SQUARE, NativeAdSize.WIDE, NativeAdSize.PORTRAIT)),
    ;

    /** The size used when the ad names none, or one this format does not allow. */
    val defaultSize: NativeAdSize get() = sizes.first()

    /** [value] if this format allows it, else [defaultSize]. */
    fun size(value: String?): NativeAdSize = sizes.find { it.value == value } ?: defaultSize

    companion object {
        /** Unknown or missing → [CARD], which shows every field the ad carries. */
        fun from(value: String?): NativeAdFormat = entries.find { it.value == value } ?: CARD
    }
}

/**
 * Which native ad a slot shows, from what the placement's fetch delivered.
 *
 * The ad already on screen stays while it is still delivered — re-running the cooldown on every
 * refresh would make an ad vanish mid-view the moment its first impression was recorded. A new
 * pick runs the same evaluator as every other template, so impression caps, dismissal and
 * cooldown mean the same thing here.
 */
fun pickNativeAd(
    delivered: List<RemoteConfigItem>,
    suppressed: Set<String>,
    current: RemoteConfigItem?,
    evaluator: RemoteConfigEvaluator,
): RemoteConfigItem? {
    val eligible = delivered.filter { it.template == NATIVE_AD_TEMPLATE && it.isInline && it.id !in suppressed }
    current?.let { shown -> eligible.find { it.id == shown.id }?.let { return it } }
    return evaluator.evaluate(eligible)
}
