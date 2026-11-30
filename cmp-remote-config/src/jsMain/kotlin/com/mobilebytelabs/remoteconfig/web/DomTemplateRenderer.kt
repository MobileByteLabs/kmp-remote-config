@file:OptIn(ExperimentalJsExport::class, DelicateCoroutinesApi::class)

package com.mobilebytelabs.remoteconfig.web

import com.mobilebytelabs.remoteconfig.model.RemoteConfigItem
import kotlinx.browser.document
import kotlinx.browser.window
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.GlobalScope
import kotlinx.coroutines.promise
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import org.w3c.dom.HTMLElement
import org.w3c.dom.events.KeyboardEvent
import kotlin.js.Promise

/**
 * Fetches this device's configs and renders the one that wins — the same choice (caps, dismissals,
 * cooldown, priority) the Compose `RemoteConfigHost` makes, drawn with plain DOM so any web stack
 * can use it. Resolves true when something was shown.
 *
 * Banners go inside [container]; dialogs, sheets and full-screen templates are overlays on `body`
 * with `role="dialog"`, `aria-modal`, a focus trap and Escape-to-dismiss when dismissible.
 */
@JsExport
fun renderTemplates(container: HTMLElement, rc: RConfig, screen: String? = null): Promise<Boolean> =
    GlobalScope.promise {
        injectStyles()
        if (!rc.fetchTemplates(screen)) return@promise false
        val item = rc.winner() ?: return@promise false
        show(container, rc, item)
        true
    }

private class Spec(
    val title: String,
    val body: String? = null,
    val image: String? = null,
    val items: List<String> = emptyList(),
    val meta: String? = null,
    val code: String? = null,
    val primary: Pair<String, String?>? = null,
    val scale: IntRange? = null,
    val tone: String = "info",
)

/** Field names and fallbacks mirror the Compose template bodies (TemplateBodies.kt). */
private fun spec(item: RemoteConfigItem): Spec {
    val p = item.payload
    fun s(k: String) = (p[k] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
    fun s(k: String, d: String) = s(k) ?: d
    fun list(k: String) = (p[k] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
    fun window(a: String, b: String) = listOfNotNull(s(a), s(b)).takeIf { it.isNotEmpty() }?.joinToString(" → ")
    return when (item.template) {
        "announcement" -> Spec(
            s("title", "Announcement"),
            s("body"),
            s("image_url"),
            primary =
            s("cta_label", "Got it") to (s("cta_action") ?: "dismiss"),
        )

        "update_available" -> Spec(
            if ((p["forced"] as? JsonPrimitive)?.booleanOrNull == true) "Update required" else "Update available",
            s("release_notes"),
            meta = s("current_version")?.let { "You have $it" },
            primary =
            "Update" to s("store_url")?.let { "url:$it" },
        )

        "policy_update" -> Spec(
            s("title", "Our terms are changing"),
            s("summary"),
            meta = s("effective_at")?.let {
                "Effective $it"
            },
            primary = "Read the policy" to s("policy_url")?.let { "url:$it" },
        )

        "paywall_upsell" -> Spec(
            s("headline", "Go further with Pro"),
            items = list("benefits"),
            meta = s("price_text"),
            primary = s("cta_label", "Subscribe") to (s("cta_action") ?: "premium"),
        )

        "incident_outage" -> Spec(
            s("title", "Service notice"),
            s("body"),
            meta = window("window_start", "window_end"),
            primary = s("status_url")?.let { "Status page" to "url:$it" },
            tone = s("severity", "info"),
        )

        "survey_nps" -> Spec(
            s("question", "How likely are you to recommend us?"),
            s("follow_up"),
            scale =
            ((p["scale_min"] as? JsonPrimitive)?.intOrNull ?: 0)..((p["scale_max"] as? JsonPrimitive)?.intOrNull ?: 10),
        )

        "whats_new" -> Spec(s("version")?.let { "Version $it" } ?: "What's new", items = list("items"))

        "promo_offer" -> Spec(
            s("headline", "A limited-time offer"),
            s("body"),
            code = s("offer_code"),
            meta = s("expires_at")?.let {
                "Ends $it"
            },
            primary = s("cta_label", "Claim offer") to (s("cta_action") ?: "url"),
        )

        "information" -> Spec(s("title", "A quick heads-up"), s("body"), tone = s("severity", "info"))

        "notification" -> Spec(
            s("title", "Update"),
            s("body"),
            primary =
            s("cta_label", "View") to (s("cta_action") ?: "deeplink"),
        )

        "maintenance" -> Spec(
            s("title", "Back shortly"),
            s("body"),
            meta = window("window_start", "window_end"),
            tone = "warning",
        )

        "geo_notice" -> Spec(
            s("title", "A note for your region"),
            s("body"),
            meta = list("regions").takeIf {
                it.isNotEmpty()
            }?.joinToString(", "),
        )

        "onboarding_tip" -> Spec(s("title", "Did you know?"), s("body"))

        "rating_prompt" -> Spec(
            s("title", "Enjoying the app?"),
            s("body"),
            primary =
            "Rate" to s("store_url")?.let { "url:$it" },
        )

        else -> Spec(s("title", item.template), s("body"))
    }
}

private fun show(container: HTMLElement, rc: RConfig, item: RemoteConfigItem) {
    val spec = spec(item)
    val overlay = item.display != "banner"
    val card = el("div", "rc-card rc-${item.display} rc-tone-${spec.tone}").apply {
        setAttribute("data-template", item.template)
        if (overlay) {
            setAttribute("role", "dialog")
            setAttribute("aria-modal", "true")
            setAttribute("aria-labelledby", "rc-title-${item.id}")
        } else {
            setAttribute("role", "status")
        }
    }
    val root = if (overlay) el("div", "rc-backdrop").apply { appendChild(card) } else card

    fun close(permanent: Boolean) {
        if (permanent) rc.report(item, "dismiss")
        root.remove()
    }

    spec.image?.let {
        card.appendChild(
            el("img", "rc-image").apply {
                setAttribute("src", it)
                setAttribute("alt", "")
            },
        )
    }
    card.appendChild(el("h2", "rc-title", spec.title).apply { id = "rc-title-${item.id}" })
    spec.body?.let { card.appendChild(el("p", "rc-body", it)) }
    if (spec.items.isNotEmpty()) {
        card.appendChild(
            el("ul", "rc-list").apply {
                spec.items.forEach { appendChild(el("li", text = it)) }
            },
        )
    }
    spec.code?.let { card.appendChild(el("code", "rc-code", it)) }
    spec.meta?.let { card.appendChild(el("p", "rc-meta", it)) }

    val actions = el("div", "rc-actions")
    spec.scale?.let { range ->
        val row = el("div", "rc-scale").apply {
            setAttribute("role", "group")
            setAttribute("aria-label", spec.title)
        }
        range.forEach { n ->
            row.appendChild(
                button("$n", "rc-score") {
                    val params: dynamic = js("({})")
                    params.score = n
                    rc.logEvent("survey_nps_response", params)
                    rc.report(item, "action")
                    close(permanent = true)
                },
            )
        }
        card.appendChild(row)
    }
    if (item.isDismissible) actions.appendChild(button("Not now", "rc-secondary") { close(permanent = true) })
    spec.primary?.let { (label, action) ->
        actions.appendChild(
            button(label, "rc-primary") {
                rc.report(item, "action")
                perform(action)
                close(permanent = true)
            },
        )
    }
    card.appendChild(actions)

    if (overlay) {
        document.body?.appendChild(root)
        trapFocus(card) { if (item.isDismissible) close(permanent = true) }
    } else {
        container.insertBefore(root, container.firstChild)
    }
    rc.report(item, "impression")
}

/** `url:…` / bare https → new tab; `deeplink:…` / `scheme://` → navigate; dismiss/premium/etc. → just close. */
private fun perform(action: String?) {
    val a = action?.trim().orEmpty()
    val value = a.substringAfter(':', "").trim()
    when {
        a.startsWith("http://") || a.startsWith("https://") -> window.open(a, "_blank", "noopener")
        a.startsWith("url:") && value.isNotEmpty() -> window.open(value, "_blank", "noopener")
        a.startsWith("deeplink:") && value.isNotEmpty() -> window.location.href = value
        a.contains("://") -> window.location.href = a
    }
}

private fun trapFocus(dialog: HTMLElement, onEscape: () -> Unit) {
    val previous = document.activeElement as? HTMLElement
    fun focusables() = dialog.querySelectorAll("button, [href], input, [tabindex]:not([tabindex='-1'])")
    (focusables().item(0) as? HTMLElement)?.focus()
    dialog.addEventListener("keydown", { e ->
        val k = e as KeyboardEvent
        when (k.key) {
            "Escape" -> {
                onEscape()
                previous?.focus()
            }

            "Tab" -> {
                val all = focusables()
                if (all.length == 0) return@addEventListener
                val first = all.item(0) as HTMLElement
                val last = all.item(all.length - 1) as HTMLElement
                if (k.shiftKey && document.activeElement == first) {
                    last.focus()
                    k.preventDefault()
                } else if (!k.shiftKey && document.activeElement == last) {
                    first.focus()
                    k.preventDefault()
                }
            }
        }
    })
}

private fun el(tag: String, cls: String? = null, text: String? = null): HTMLElement =
    (document.createElement(tag) as HTMLElement).apply {
        cls?.let { className = it }
        text?.let { textContent = it }
    }

private fun button(label: String, cls: String, onClick: () -> Unit): HTMLElement =
    el("button", "rc-btn $cls", label).apply {
        setAttribute("type", "button")
        addEventListener("click", { onClick() })
    }

private var stylesInjected = false

/** The renderer's stylesheet, injected once. Override any `.rc-*` rule from the host page. */
private fun injectStyles() {
    if (stylesInjected) return
    stylesInjected = true
    document.head?.appendChild(
        el("style").apply {
            setAttribute("data-rconfig", "")
            textContent = RCONFIG_CSS
        },
    )
}

private const val RCONFIG_CSS = """
.rc-backdrop{position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;padding:16px}
.rc-card{font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;background:#fff;border-radius:14px;padding:20px;box-shadow:0 10px 30px rgba(15,23,42,.18);max-width:440px;width:100%;box-sizing:border-box}
.rc-bottom_sheet{position:fixed;left:0;right:0;bottom:0;max-width:none;border-radius:16px 16px 0 0}
.rc-backdrop:has(.rc-bottom_sheet){align-items:flex-end;padding:0}
.rc-fullscreen{max-width:none;height:100%;border-radius:0;display:flex;flex-direction:column;justify-content:center}
.rc-backdrop:has(.rc-fullscreen){padding:0}
.rc-banner{max-width:none;border-radius:10px;box-shadow:none;border:1px solid #e2e8f0;margin-bottom:12px;padding:14px 16px}
.rc-tone-warning,.rc-tone-major{border-left:4px solid #f59e0b}.rc-tone-critical{border-left:4px solid #dc2626}
.rc-title{font-size:18px;font-weight:700;margin:0 0 6px}.rc-body{margin:0 0 10px;color:#334155}
.rc-meta{margin:6px 0 0;font-size:13px;color:#64748b}.rc-image{width:100%;border-radius:10px;margin-bottom:12px}
.rc-list{margin:4px 0 10px;padding-left:20px}.rc-code{display:inline-block;padding:4px 10px;border:1px dashed #6366f1;border-radius:6px;font-weight:700;letter-spacing:.05em}
.rc-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap}
.rc-btn{font:inherit;font-weight:600;border-radius:999px;padding:8px 16px;cursor:pointer;border:1px solid transparent}
.rc-primary{background:#4f46e5;color:#fff}.rc-secondary{background:transparent;color:#475569;border-color:#cbd5e1}
.rc-btn:focus-visible{outline:3px solid #a5b4fc;outline-offset:2px}
.rc-scale{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.rc-score{min-width:38px;padding:6px 0;background:#eef2ff;color:#3730a3}
"""
