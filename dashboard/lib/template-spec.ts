/**
 * What each builtin template shows, field by field — the same field names, fallbacks, eyebrows
 * and secondary labels as the Compose bodies (cmp-remote-config-compose …/templates/TemplateBodies.kt)
 * and the web renderer (cmp-remote-config …/web/DomTemplateRenderer.kt). A change to a body's
 * fields belongs in all three; __tests__/template-spec.test.ts pins the mapping.
 */
export type TemplateSpec = {
  eyebrow?: string
  title: string
  body?: string
  image?: string
  items?: string[]
  meta?: string
  code?: string
  primary?: string
  secondary?: string
  scale?: [number, number]
  tone?: "info" | "warning" | "critical"
  center?: boolean
}

type P = Record<string, unknown>
const s = (p: P, k: string) => (typeof p[k] === "string" && (p[k] as string).trim() ? (p[k] as string) : undefined)
const list = (p: P, k: string) => (Array.isArray(p[k]) ? (p[k] as unknown[]).filter((x): x is string => typeof x === "string") : [])
const n = (p: P, k: string, d: number) => (typeof p[k] === "number" ? (p[k] as number) : d)
const range = (p: P, a: string, b: string) => [s(p, a), s(p, b)].filter(Boolean).join(" → ") || undefined
const sev = (v?: string): TemplateSpec["tone"] => (v === "critical" || v === "major" ? "critical" : v === "warning" ? "warning" : "info")

export function templateSpec(template: string, p: P, dismissible = true): TemplateSpec {
  const later = (label: string) => (dismissible ? label : undefined)
  switch (template) {
    case "announcement":
      return { eyebrow: "New feature", title: s(p, "title") ?? "Announcement", body: s(p, "body"), image: s(p, "image_url"),
        primary: s(p, "cta_label") ?? "Got it", secondary: later("Not now") }
    case "notification":
      return { eyebrow: "Notice", title: s(p, "title") ?? "Update", body: s(p, "body"), primary: s(p, "cta_label") ?? "View", secondary: later("Not now") }
    case "update_available": {
      const forced = p.forced === true
      return { eyebrow: forced ? "Update required" : "Update available", title: forced ? "Update required" : "Update available",
        body: s(p, "release_notes"), meta: s(p, "current_version") && `You have ${s(p, "current_version")}`,
        primary: "Update", secondary: forced ? undefined : "Later" }
    }
    case "policy_update":
      return { eyebrow: "Policy update", title: s(p, "title") ?? "Our terms are changing", body: s(p, "summary"),
        meta: s(p, "effective_at") && `Effective ${s(p, "effective_at")}`, primary: "I agree", secondary: s(p, "policy_url") && "Read the policy" }
    case "paywall_upsell":
      return { eyebrow: "Upgrade", title: s(p, "headline") ?? "Go further with Pro", items: list(p, "benefits"), meta: s(p, "price_text"),
        primary: s(p, "cta_label") ?? "Subscribe", secondary: later("Maybe later") }
    case "incident_outage":
      return { eyebrow: "Service notice", title: s(p, "title") ?? "Service notice", body: s(p, "body"),
        meta: range(p, "window_start", "window_end"), primary: s(p, "status_url") && "Status page", tone: sev(s(p, "severity")) }
    case "survey_nps":
      return { eyebrow: "Feedback", title: s(p, "question") ?? "How likely are you to recommend us?", body: s(p, "follow_up"),
        scale: [n(p, "scale_min", 0), n(p, "scale_max", 10)], secondary: later("Not now") }
    case "whats_new":
      return { eyebrow: "What's new", title: s(p, "version") ? `Version ${s(p, "version")}` : "What's new", items: list(p, "items"), primary: "Got it" }
    case "promo_offer":
      return { eyebrow: "Offer", title: s(p, "headline") ?? "A limited-time offer", body: s(p, "body"), code: s(p, "offer_code"),
        meta: s(p, "expires_at") && `Ends ${s(p, "expires_at")}`, primary: s(p, "cta_label") ?? "Claim offer", secondary: later("No thanks") }
    case "native_ad":
      return { eyebrow: s(p, "sponsored_label") ?? "Sponsored", title: s(p, "headline") ?? "Native ad", body: s(p, "body"), image: s(p, "image_url"), primary: s(p, "cta_label") }
    case "information":
      return { title: s(p, "title") ?? "A quick heads-up", body: s(p, "body"), tone: sev(s(p, "severity")), secondary: later("Dismiss") }
    case "maintenance":
      return { title: s(p, "title") ?? "Back shortly", body: s(p, "body"), meta: range(p, "window_start", "window_end"), tone: "warning", center: true }
    case "geo_notice":
      return { eyebrow: list(p, "regions").length ? `For ${list(p, "regions").join(", ")}` : undefined,
        title: s(p, "title") ?? "A note for your region", body: s(p, "body"), primary: "Got it" }
    case "onboarding_tip":
      return { title: s(p, "title") ?? "Did you know?", body: s(p, "body"), primary: "Got it" }
    case "rating_prompt":
      return { title: s(p, "title") ?? "Enjoying the app?", body: s(p, "body"), primary: "Rate", secondary: later("Not now"), center: true }
    default:
      return { title: s(p, "title") ?? template, body: s(p, "body"), primary: s(p, "cta_label") }
  }
}

/** Realistic copy for each builtin — what "Use this template" starts from. */
export const TEMPLATE_SAMPLES: Record<string, { display: string; payload: P }> = {
  announcement: { display: "dialog", payload: { title: "Dark mode is here", body: "Every screen now follows your system theme automatically.", cta_label: "Got it", cta_action: "dismiss" } },
  notification: { display: "bottom_sheet", payload: { title: "Your order has shipped", body: "It's on the way — arriving Thursday.", cta_label: "Track order", cta_action: "deeplink:app://orders/latest" } },
  update_available: { display: "dialog", payload: { forced: false, release_notes: "Faster sync, offline mode and 30 bug fixes.", current_version: "2.3.1", store_url: "https://play.google.com/store/apps/details?id=com.example.app" } },
  policy_update: { display: "fullscreen", payload: { title: "We've updated our privacy policy", summary: "We now explain how long we keep data and how to delete it.", effective_at: "1 Jan 2027", policy_url: "https://example.com/privacy" } },
  paywall_upsell: { display: "bottom_sheet", payload: { headline: "Go further with Pro", benefits: ["Unlimited projects", "Offline access", "Priority support"], price_text: "₹299 / month · cancel anytime", cta_label: "Start free trial", cta_action: "premium" } },
  incident_outage: { display: "banner", payload: { severity: "major", title: "Payments are delayed", body: "We're fixing an issue with card payments. Your money is safe.", status_url: "https://status.example.com" } },
  survey_nps: { display: "bottom_sheet", payload: { question: "How likely are you to recommend us to a friend?", follow_up: "Takes one tap.", scale_min: 0, scale_max: 10 } },
  whats_new: { display: "dialog", payload: { version: "3.0", items: ["Redesigned home", "Widgets", "Faster search"] } },
  promo_offer: { display: "dialog", payload: { headline: "40% off this weekend", body: "Annual plan, this weekend only.", offer_code: "WEEKEND40", expires_at: "Sunday midnight", cta_label: "Claim offer", cta_action: "premium" } },
  information: { display: "banner", payload: { title: "Scheduled maintenance tonight", body: "Sync may pause between 2 and 3 AM.", severity: "info" } },
  maintenance: { display: "fullscreen", payload: { title: "Back shortly", body: "We're upgrading our servers. This usually takes 20 minutes.", window_start: "02:00", window_end: "02:20 UTC" } },
  geo_notice: { display: "bottom_sheet", payload: { title: "Prices now include VAT", body: "From 1 March, prices shown include local VAT.", regions: ["EU", "UK"] } },
  onboarding_tip: { display: "banner", payload: { title: "Swipe to archive", body: "Swipe any message left to archive it." } },
  rating_prompt: { display: "dialog", payload: { title: "Enjoying the app?", body: "A quick rating helps others find us.", store_url: "https://play.google.com/store/apps/details?id=com.example.app" } },
  native_ad: { display: "inline", payload: { format: "card", headline: "Weekend sale — up to 50% off", body: "Thousands of deals across fashion, home and tech. Ends Sunday.", image_url: "https://images.unsplash.com/photo-1607082348824-0a96f2a4b9da?w=800&q=70", cta_label: "Shop the sale", cta_action: "deeplink:app://sale", sponsored_label: "Sponsored", advertiser: "Acme Store" } },
}
