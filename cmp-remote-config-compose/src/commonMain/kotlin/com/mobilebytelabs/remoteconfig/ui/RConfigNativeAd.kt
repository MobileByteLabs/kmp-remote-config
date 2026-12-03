package com.mobilebytelabs.remoteconfig.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.mobilebytelabs.remoteconfig.NATIVE_AD_TEMPLATE
import com.mobilebytelabs.remoteconfig.NativeAdFormat
import com.mobilebytelabs.remoteconfig.NativeAdSize
import com.mobilebytelabs.remoteconfig.RConfigCore
import com.mobilebytelabs.remoteconfig.RemoteConfig
import com.mobilebytelabs.remoteconfig.dispatch.ActionDispatcher
import com.mobilebytelabs.remoteconfig.model.ActionType
import com.mobilebytelabs.remoteconfig.model.RemoteConfigItem
import com.mobilebytelabs.remoteconfig.pickNativeAd
import com.mobilebytelabs.remoteconfig.ui.templates.TemplatePayload
import com.mobilebytelabs.remoteconfig.ui.templates.parseCtaAction
import com.mobilebytelabs.remoteconfig.updates

/**
 * A native ad slot. Put it where the ad belongs in your layout; it shows the `native_ad` config the
 * dashboard targets at [placement] — in its format (banner, compact row, card or media hero) — and
 * nothing at all when none applies, so the layout simply closes up.
 *
 * Whether it shows is entirely remote config: publish, schedule, conditions (platform, version,
 * country, custom signals such as `premium = false`), staged rollout and frequency caps. A publish
 * reaches a slot on screen over realtime.
 *
 * ```
 * LazyColumn {
 *     items(feed.take(3)) { Row(it) }
 *     item { RConfigNativeAd("home_feed", Modifier.padding(16.dp)) }
 *     items(feed.drop(3)) { Row(it) }
 * }
 * ```
 *
 * Impressions, taps (`action`) and dismissals are reported like every other template, so the
 * dashboard's analytics show each ad's CTR.
 *
 * @param size forces a size for this slot (when the ad's format allows it) — e.g. a sidebar that only
 *   fits a [NativeAdSize.MEDIUM] rectangle. Null uses the size chosen in the dashboard.
 */
@Composable
fun RConfigNativeAd(
    placement: String,
    modifier: Modifier = Modifier,
    size: NativeAdSize? = null,
    core: RConfigCore = RemoteConfig.core,
    onAction: ((actionType: ActionType, actionValue: String?) -> Unit)? = null,
) {
    // Its own fetch: placements are screen-targeted, and the overlay host's request carries no screen.
    val viewModel = remember(core) {
        RemoteConfigViewModel(core.service, core.evaluator, core.store, core.deviceIdProvider)
    }
    LaunchedEffect(viewModel, placement) {
        viewModel.fetchAndEvaluate(placement, setOf(NATIVE_AD_TEMPLATE))
        // A publish (realtime) re-asks, so an ad turned on, off or edited reaches the slot on screen.
        core.remoteConfig.updates.collect { viewModel.fetchAndEvaluate(placement, setOf(NATIVE_AD_TEMPLATE)) }
    }
    val state by viewModel.state.collectAsState()
    val shown = remember(placement) { ShownAd() }
    val ad = remember(state.delivered, state.suppressed) {
        pickNativeAd(state.delivered, state.suppressed, shown.item, core.evaluator).also { shown.item = it }
    } ?: return

    LaunchedEffect(ad.id) { viewModel.onInlineShown(ad.id) }

    val p = remember(ad) { TemplatePayload(ad.payload) }
    val onClick = {
        viewModel.onInlineAction(ad.id)
        p.string("cta_action")?.let { raw ->
            val cta = parseCtaAction(raw)
            if (onAction != null) onAction(cta.type, cta.value) else ActionDispatcher.dispatch(cta.type, cta.value, ad)
        }
        Unit
    }
    val onClose = if (ad.isDismissible) ({ viewModel.onConfigDismissed(ad.id, permanent = true) }) else null
    NativeAdContent(p, onClick, onClose, modifier, size)
}

/** Not Compose state: remembering the pick must not trigger another composition. */
private class ShownAd {
    var item: RemoteConfigItem? = null
}

/** Renders one native ad as authored — also what a preview or a gallery uses. */
@Composable
fun RConfigNativeAdContent(
    item: RemoteConfigItem,
    modifier: Modifier = Modifier,
    size: NativeAdSize? = null,
    onClick: () -> Unit = {},
) {
    val p = remember(item) { TemplatePayload(item.payload) }
    NativeAdContent(p, onClick, if (item.isDismissible) ({}) else null, modifier, size)
}

/** Everything one ad shows, resolved once from its payload. */
private class AdFields(p: TemplatePayload, primary: Color) {
    val format = NativeAdFormat.from(p.string("format"))
    val headline = p.string("headline", "")
    val body = p.string("body")
    val cta = p.string("cta_label")
    val image = p.string("image_url")
    val icon = p.string("icon_url") ?: image
    val accent = p.string("accent_color")?.let(::parseHex) ?: primary
    val label = listOfNotNull(p.string("sponsored_label", "Sponsored"), p.string("advertiser")).joinToString(" · ")
}

@Composable
private fun NativeAdContent(
    p: TemplatePayload,
    onClick: () -> Unit,
    onClose: (() -> Unit)?,
    modifier: Modifier,
    forced: NativeAdSize?,
) {
    val ad = AdFields(p, MaterialTheme.colorScheme.primary)
    // A forced size the format does not allow is ignored: drawing an undesigned combination would be worse.
    val size = forced?.takeIf { it in ad.format.sizes } ?: ad.format.size(p.string("size"))
    val edgeToEdge = size == NativeAdSize.FULL_WIDTH
    val shape = when {
        edgeToEdge -> RectangleShape
        ad.format == NativeAdFormat.BANNER -> RoundedCornerShape(12.dp)
        else -> RoundedCornerShape(16.dp)
    }
    // Fixed-size units keep their size on wide screens and centre themselves, like the ad units they mirror.
    val bounds = when (size) {
        NativeAdSize.LEADERBOARD -> Modifier.widthIn(max = 728.dp).height(90.dp)

        NativeAdSize.MEDIUM -> if (ad.format ==
            NativeAdFormat.CARD
        ) {
            Modifier.widthIn(max = 300.dp).height(250.dp)
        } else {
            Modifier
        }

        else -> Modifier
    }

    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Surface(
            modifier = bounds
                .fillMaxWidth()
                .semantics(mergeDescendants = true) { contentDescription = "${ad.label}: ${ad.headline}" }
                .clip(shape)
                .clickable(role = Role.Button, onClick = onClick),
            shape = shape,
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            tonalElevation = 1.dp,
        ) {
            Box {
                when (ad.format) {
                    NativeAdFormat.BANNER -> BannerAd(ad, size, onClick, onClose)
                    NativeAdFormat.COMPACT -> CompactAd(ad, size, onClick)
                    NativeAdFormat.CARD -> CardAd(ad, size, onClick)
                    NativeAdFormat.MEDIA -> MediaAd(ad, size, onClick)
                }
                if (onClose != null && ad.format != NativeAdFormat.BANNER) {
                    Box(Modifier.align(Alignment.TopEnd).padding(6.dp)) { CloseButton(onClose) }
                }
            }
        }
    }
}

@Composable
private fun BannerAd(ad: AdFields, size: NativeAdSize, onClick: () -> Unit, onClose: (() -> Unit)?) {
    val roomy = size == NativeAdSize.LARGE || size == NativeAdSize.LEADERBOARD
    // The large banner exists to give the copy room: its button sits under the text, not beside it —
    // inline, on a phone with a large font, it squeezed the headline to a word. A leaderboard has the width.
    val ctaBelow = size == NativeAdSize.LARGE
    Row(
        Modifier.fillMaxWidth()
            .then(if (size == NativeAdSize.LEADERBOARD) Modifier.fillMaxHeight() else Modifier)
            .padding(horizontal = 12.dp, vertical = if (roomy) 14.dp else 8.dp),
        verticalAlignment = if (ctaBelow) Alignment.Top else Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        AdIcon(ad.icon, if (roomy) 56 else 36)
        Column(Modifier.weight(1f)) {
            AdLabel(ad.label)
            Text(
                ad.headline,
                style = if (roomy) MaterialTheme.typography.titleMedium else MaterialTheme.typography.titleSmall,
                maxLines = if (size == NativeAdSize.STANDARD || size == NativeAdSize.FULL_WIDTH) 1 else 2,
                overflow = TextOverflow.Ellipsis,
            )
            if (roomy) {
                ad.body?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = if (ctaBelow) 2 else 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (ctaBelow && ad.cta != null) {
                Button(
                    onClick = onClick,
                    colors = ButtonDefaults.buttonColors(containerColor = ad.accent),
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    modifier = Modifier.padding(top = 8.dp).height(36.dp),
                ) {
                    Text(ad.cta, maxLines = 1)
                }
            }
        }
        if (ad.cta != null && !ctaBelow) {
            if (roomy) {
                Button(onClick = onClick, colors = ButtonDefaults.buttonColors(containerColor = ad.accent)) {
                    Text(ad.cta, maxLines = 1)
                }
            } else {
                FilledTonalButton(onClick = onClick, contentPadding = PaddingValues(horizontal = 14.dp)) {
                    Text(ad.cta, maxLines = 1)
                }
            }
        }
        if (onClose != null) CloseButton(onClose)
    }
}

@Composable
private fun CompactAd(ad: AdFields, size: NativeAdSize, onClick: () -> Unit) {
    Row(
        Modifier.padding(12.dp).padding(end = 28.dp),
        verticalAlignment = if (size == NativeAdSize.LARGE) Alignment.Top else Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        AdIcon(
            ad.icon,
            when (size) {
                NativeAdSize.SMALL -> 40
                NativeAdSize.LARGE -> 72
                else -> 56
            },
        )
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            AdLabel(ad.label)
            Text(
                ad.headline,
                style = MaterialTheme.typography.titleMedium,
                maxLines = if (size ==
                    NativeAdSize.LARGE
                ) {
                    2
                } else {
                    1
                },
                overflow = TextOverflow.Ellipsis,
            )
            if (size != NativeAdSize.SMALL) {
                ad.body?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = if (size ==
                            NativeAdSize.LARGE
                        ) {
                            3
                        } else {
                            2
                        },
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (ad.cta != null) {
                if (size == NativeAdSize.LARGE) {
                    Button(
                        onClick = onClick,
                        colors = ButtonDefaults.buttonColors(containerColor = ad.accent),
                        modifier = Modifier.padding(top = 6.dp),
                    ) {
                        Text(ad.cta)
                    }
                } else {
                    Text(
                        ad.cta,
                        style = MaterialTheme.typography.labelLarge,
                        color = ad.accent,
                        modifier = Modifier.padding(top = 2.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun CardAd(ad: AdFields, size: NativeAdSize, onClick: () -> Unit) {
    when (size) {
        // Thumbnail beside the text: a card that fits where a list row would.
        NativeAdSize.SMALL -> Row(Modifier.height(IntrinsicSize.Min)) {
            AdImage(ad.image, Modifier.width(112.dp).fillMaxHeight().heightIn(min = 112.dp))
            Column(
                Modifier.weight(1f).padding(12.dp).padding(end = 20.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                AdLabel(ad.label)
                Text(
                    ad.headline,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                ad.body?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                ad.cta?.let { Text(it, style = MaterialTheme.typography.labelLarge, color = ad.accent) }
            }
        }

        // The 300×250 medium rectangle: image fills what the text leaves.
        NativeAdSize.MEDIUM -> Column(Modifier.fillMaxSize()) {
            AdImage(ad.image, Modifier.fillMaxWidth().weight(1f))
            Column(
                Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                AdLabel(ad.label)
                Text(
                    ad.headline,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (ad.cta != null) {
                    Button(
                        onClick = onClick,
                        colors = ButtonDefaults.buttonColors(containerColor = ad.accent),
                        contentPadding = PaddingValues(vertical = 4.dp),
                        modifier = Modifier.fillMaxWidth().height(36.dp),
                    ) {
                        Text(ad.cta, style = MaterialTheme.typography.labelLarge)
                    }
                }
            }
        }

        else -> Column {
            ad.image?.let { AdImage(it, Modifier.fillMaxWidth().aspectRatio(16f / 9f)) }
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                AdLabel(ad.label)
                Text(ad.headline, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                ad.body?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (ad.cta != null) {
                    Button(
                        onClick = onClick,
                        colors = ButtonDefaults.buttonColors(containerColor = ad.accent),
                        modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                    ) {
                        Text(ad.cta)
                    }
                }
            }
        }
    }
}

@Composable
private fun MediaAd(ad: AdFields, size: NativeAdSize, onClick: () -> Unit) {
    val ratio = when (size) {
        NativeAdSize.SQUARE -> 1f
        NativeAdSize.WIDE -> 16f / 9f
        NativeAdSize.PORTRAIT -> 4f / 5f
        else -> 4f / 3f
    }
    val tall = size == NativeAdSize.PORTRAIT || size == NativeAdSize.SQUARE
    Box(Modifier.fillMaxWidth().aspectRatio(ratio)) {
        AdImage(ad.image, Modifier.matchParentSize())
        Box(
            Modifier.matchParentSize().background(
                Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.78f))),
            ),
        )
        Column(Modifier.align(Alignment.BottomStart).padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(ad.label, style = MaterialTheme.typography.labelSmall, color = Color.White.copy(alpha = 0.85f))
            Text(
                ad.headline,
                style = if (tall) MaterialTheme.typography.headlineMedium else MaterialTheme.typography.headlineSmall,
                color = Color.White,
                fontWeight = FontWeight.SemiBold,
                maxLines = if (size == NativeAdSize.WIDE) 1 else 2,
                overflow = TextOverflow.Ellipsis,
            )
            if (size != NativeAdSize.WIDE) {
                ad.body?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodyMedium,
                        color = Color.White.copy(alpha = 0.9f),
                        maxLines = if (tall) 3 else 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (ad.cta != null) {
                Button(
                    onClick = onClick,
                    colors = ButtonDefaults.buttonColors(containerColor = ad.accent),
                    modifier = if (tall) Modifier.fillMaxWidth() else Modifier,
                ) {
                    Text(ad.cta)
                }
            }
        }
    }
}

@Composable
private fun AdLabel(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

@Composable
private fun AdImage(url: String?, modifier: Modifier) {
    val m = modifier.background(MaterialTheme.colorScheme.surfaceVariant)
    if (url !=
        null
    ) {
        AsyncImage(url, contentDescription = null, contentScale = ContentScale.Crop, modifier = m)
    } else {
        Box(m)
    }
}

@Composable
private fun AdIcon(url: String?, sizeDp: Int) {
    AdImage(url, Modifier.size(sizeDp.dp).clip(RoundedCornerShape(if (sizeDp >= 56) 14.dp else 10.dp)))
}

@Composable
private fun CloseButton(onClose: () -> Unit) {
    Box(
        Modifier.size(28.dp).clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.8f))
            .clickable(role = Role.Button, onClickLabel = "Hide ad", onClick = onClose)
            .semantics { contentDescription = "Hide ad" },
        contentAlignment = Alignment.Center,
    ) { Text("✕", style = MaterialTheme.typography.labelMedium) }
}

/** `#RRGGBB` or `#AARRGGBB`; anything else falls back to the theme's primary. */
internal fun parseHex(raw: String): Color? {
    val hex = raw.removePrefix("#")
    val v = hex.toLongOrNull(16) ?: return null
    return when (hex.length) {
        6 -> Color(0xFF000000 or v)
        8 -> Color(v)
        else -> null
    }
}
