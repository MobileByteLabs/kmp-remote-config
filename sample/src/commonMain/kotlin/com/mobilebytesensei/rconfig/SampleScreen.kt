package com.mobilebytesensei.rconfig

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.mobilebytelabs.remoteconfig.ConfigUpdate
import com.mobilebytelabs.remoteconfig.ConfigUpdateListener
import com.mobilebytelabs.remoteconfig.FetchStatus
import com.mobilebytelabs.remoteconfig.model.DisplayType
import com.mobilebytelabs.remoteconfig.model.RemoteConfigItem
import com.mobilebytelabs.remoteconfig.model.RemoteConfigTemplate
import com.mobilebytelabs.remoteconfig.ui.RConfigNativeAd
import com.mobilebytelabs.remoteconfig.ui.RemoteConfigHost
import com.mobilebytelabs.remoteconfig.ui.RemoteConfigSurface
import io.ktor.util.date.GMTDate
import kotlinx.coroutines.launch

/*
 * The sample screen, demonstrating BOTH halves of the SDK in one place:
 *
 *  - **values** — typed reads through `RemoteConfigClient`. Pure Kotlin, no Compose involved;
 *    the identical calls work in a server, a CLI, or a watch complication.
 *  - **surfaces** — a delivered UI config rendered by the Compose layer.
 *
 * Keeping them visibly separate is the point. A host app usually wants the first and only
 * sometimes the second, and the library is split into two artefacts precisely so taking the
 * values does not drag a renderer onto a target that has no Compose runtime.
 */
/**
 * What THIS screen is willing to show.
 *
 * A real app declares this per screen rather than leaving it app-wide, which is what keeps a
 * paywall off a settings screen: the settings screen simply never names it. Note what is
 * absent — `paywall_upsell` and `promo_offer` belong on a screen that sells something,
 * `survey_nps` after a task rather than on arrival.
 *
 * These four are the ones that legitimately interrupt on app open: a required update, changed
 * terms, a launch announcement, and an incident the user is probably already feeling.
 */
private val HomeTemplates = arrayOf(
    RemoteConfigTemplate.UpdateAvailable,
    RemoteConfigTemplate.PolicyUpdate,
    RemoteConfigTemplate.Announcement,
    RemoteConfigTemplate.IncidentOutage,
)

@Composable
fun SampleScreen(config: SampleRemoteConfig) {
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    var lastResult by remember { mutableStateOf<String?>(null) }
    // Which template the gallery is currently rendering, or null for none.
    var preview by remember { mutableStateOf<RemoteConfigItem?>(null) }

    // Firebase-style parameter state: bumped after fetch/activate so the rows recompose.
    var paramsVersion by remember { mutableStateOf(0) }
    var paramsNote by remember { mutableStateOf<String?>(null) }
    val params = config.parameters

    // First composition: surfaces for this screen, and fetchAndActivate for parameters — values
    // restored from the last session are already active (source REMOTE) before this returns.
    LaunchedEffect(Unit) {
        refreshing = true
        lastResult = if (config.refresh(screen = "home")) "fetched" else config.lastRejection ?: "unavailable"
        params.fetchAndActivate()
        paramsVersion++
        refreshing = false
    }

    // Real-time: a publish on the dashboard reaches this screen within seconds. The SDK fetches;
    // this demo activates at once so the change is visible — a real app picks its moment.
    var realtimeNote by remember { mutableStateOf("realtime: listening") }
    DisposableEffect(params) {
        val registration = params.addOnConfigUpdateListener(object : ConfigUpdateListener {
            override fun onUpdate(update: ConfigUpdate) {
                params.activate()
                realtimeNote =
                    "realtime: updated ${update.updatedKeys.sorted().joinToString().ifEmpty { "(no value changed)" }}"
                paramsVersion++
            }
            override fun onError(status: FetchStatus) {
                realtimeNote = "realtime: refetch $status"
            }
        })
        onDispose { registration.remove() }
    }

    SampleTheme {
        Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Column(
                modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text("rconfig sample", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Text(
                    SampleConfig.APPLICATION_ID,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                // A native ad slot: shows the native_ad targeted at "sample_top", or takes no space.
                RConfigNativeAd("sample_top")

                // ── the headless half ──────────────────────────────────────────
                Text("Values", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text(
                    "Fetch downloads; Activate applies. Each value shows where it came from — REMOTE " +
                        "(activated now or in an earlier session), DEFAULT (the app's bundled default) " +
                        "or STATIC (no value anywhere).",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                key(paramsVersion) {
                    for (k in listOf(
                        "welcome_banner_enabled",
                        "max_upload_mb",
                        "checkout_copy",
                        "targeting_probe",
                        "realtime_probe",
                        "cta_copy",
                    )) {
                        val v = params.getValue(k)
                        ValueRow(k, "${v.asString()} · ${v.source}")
                    }
                    Text(
                        "last fetch: ${params.lastFetchStatus}" +
                            (
                                params.lastFetchTimeMs?.let {
                                    " at ${GMTDate(it).let { d ->
                                        "${d.hours.pad()}:${d.minutes.pad()}:${d.seconds.pad()} UTC"
                                    }}"
                                }
                                    ?: ""
                                ),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Button(
                        enabled = !refreshing,
                        onClick = {
                            scope.launch {
                                refreshing = true
                                // A debug sample: shorten the server's interval to the 60 s floor so Fetch is testable.
                                paramsNote = "fetch: ${params.fetch(minimumIntervalSeconds = 60)}"
                                paramsVersion++
                                refreshing = false
                            }
                        },
                    ) { Text(if (refreshing) "Fetching…" else "Fetch") }
                    Button(onClick = {
                        paramsNote = if (params.activate()) "activated" else "nothing new to activate"
                        paramsVersion++
                    }) { Text("Activate") }
                    paramsNote?.let {
                        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                    }
                }
                // Server-delivered SDK settings (dashboard → SDK settings), applied without a publish.
                val sdk = remember(paramsVersion) { params.settings }
                Text(
                    "sdk settings: interval ${sdk.fetchIntervalSeconds}s · ${if (sdk.enabled) "enabled" else "kill switch on"}",
                    Modifier.testTag("sdk-settings"),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    realtimeNote,
                    Modifier.testTag("realtime-note"),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                )

                // A/B demo: the button reads `cta_copy` (an experiment may set it — reading it reports the
                // exposure) and tapping it logs the experiment's goal event.
                var purchases by remember { mutableStateOf(0) }
                // Re-read when the active values change (Fetch/Activate/realtime bump paramsVersion).
                val cta = remember(paramsVersion) { params.getString("cta_copy") ?: "Buy now" }
                Button(modifier = Modifier.testTag("cta-button"), onClick = {
                    params.logEvent("purchase")
                    purchases++
                }) { Text(cta) }
                if (purchases > 0) Text("purchase logged ×$purchases", style = MaterialTheme.typography.bodySmall)

                // A REFUSAL is shown, not swallowed. The 3.5.28 SDK returned an empty list for
                // every failure, so a revoked key and "nothing to show" looked identical — the
                // exact defect this product exists to remove.
                lastResult?.let {
                    Text(
                        "surfaces: $it",
                        style = MaterialTheme.typography.bodySmall,
                        color = if (it ==
                            "fetched"
                        ) {
                            MaterialTheme.colorScheme.primary
                        } else {
                            MaterialTheme.colorScheme.error
                        },
                    )
                }

                // ── the Compose half ───────────────────────────────────────────
                Text("Surfaces", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)

                // DELIVERY: whichever single config the evaluator chose for this device right
                // now, rendered through the real Host. This is what a user would actually see,
                // and the one line a host app writes.
                val active = config.activeConfig
                if (active == null) {
                    Text(
                        "No UI config is eligible right now. That is a normal state: the evaluator " +
                            "drops value-only configs, and applies impression caps, dismissal and " +
                            "cooldown on top of what the server already targeted.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    Text(
                        "active app-wide: ${active.template} \u00b7 ${active.display}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        "this screen hosts: " + HomeTemplates.joinToString(" \u00b7 ") { it.id },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    // The point of the scope, made visible. Deliberately does NOT claim this is
                    // why nothing rendered: a declared template can also be sitting out because
                    // its impression cap is spent, and attributing that to the scope would
                    // teach the reader something false about their own app.
                    if (HomeTemplates.none { it.id == active.template }) {
                        Text(
                            "${active.template} is live app-wide, but this screen did not declare " +
                                "it \u2014 so it can only appear in the gallery below, never here.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                }

                // Composed UNCONDITIONALLY, and deliberately so.
                //
                // It used to sit inside the `else` above, gated on the sample's own client
                // having an active config — a different instance, with its own fetch. Offline
                // that client fails, `active` is null, and the Host was never composed at all:
                // the SDK's own fetch never ran, and the screen looked like the SDK had done
                // nothing when in fact it had never been asked.
                //
                // The Host decides for itself whether it has anything to show. Gating it on
                // another object's state is how a host app accidentally disables it.
                RemoteConfigHost(*HomeTemplates)

                // GALLERY: every template the control plane delivered, on demand.
                //
                // Deliberately separate from the Host above. The Host answers "what does THIS
                // user see", which is one item after impression caps and cooldown; the gallery
                // answers "what does each template look like", which is the question a sample
                // exists to answer. Rendering them through the same path would mean opening the
                // gallery consumed the impressions a real user was owed — max_impressions
                // defaults to 1.
                // Split by whether the config RENDERS. `feature_flag` has display "none" and
                // renders_ui=false, so DisplayType.from() returns null and RemoteConfigSurface
                // draws nothing — putting it in the tappable list made a row that silently did
                // nothing when pressed, which is the dead-clickable class this product's own
                // rules forbid. It is reported instead, because it IS delivered and hiding it
                // would misrepresent the envelope.
                val delivered = config.deliveredConfigs
                val renderable = delivered.filter { DisplayType.from(it.display) != null }
                val valueOnly = delivered.size - renderable.size
                if (renderable.isNotEmpty()) {
                    Text(
                        "Templates",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        "${renderable.size} of ${delivered.size} delivered configs render a surface. " +
                            "Tap one to see it. " +
                            "These use RemoteConfigSurface, which draws a config the APP chose " +
                            "rather than the one the evaluator picked \u2014 so previewing one " +
                            "does not spend the impression a real user is owed.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )

                    for (item in renderable) {
                        TextButton(
                            onClick = { preview = if (preview?.id == item.id) null else item },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                "${item.template}  \u00b7  ${item.display}",
                                modifier = Modifier.weight(1f),
                                style = MaterialTheme.typography.bodyMedium,
                                textAlign = TextAlign.Start,
                            )
                            Text(
                                if (preview?.id == item.id) "hide" else "show",
                                style = MaterialTheme.typography.labelMedium,
                            )
                        }
                    }

                    // Rendered OUTSIDE the list so a dialog or bottom sheet is not nested inside
                    // a scrolling column, which clips it.
                    preview?.let { item ->
                        RemoteConfigSurface(
                            item = item,
                            onDismiss = { preview = null },
                        )
                    }

                    if (valueOnly > 0) {
                        Text(
                            "$valueOnly value-only config(s) also arrived \u2014 feature_flag and " +
                                "friends carry no surface, so the evaluator drops them from UI " +
                                "delivery and there is nothing to render.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ValueRow(key: String, value: String?) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(key, style = MaterialTheme.typography.bodyMedium)
        Text(
            value ?: "—",
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold,
            color = if (value ==
                null
            ) {
                MaterialTheme.colorScheme.onSurfaceVariant
            } else {
                MaterialTheme.colorScheme.onSurface
            },
        )
    }
}

private fun Int.pad(): String = toString().padStart(2, '0')
