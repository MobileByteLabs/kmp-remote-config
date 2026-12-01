/**
 * The scenario library — ready-made configs for situations most apps meet. Each is a builtin
 * template + display + copy; adopting one opens the config form prefilled, and nothing reaches a
 * device until the operator saves AND publishes. Copy is deliberately generic; edit it per app.
 */
export type Preset = {
  id: string
  category: Category
  title: string
  description: string
  template: string
  display: "dialog" | "bottom_sheet" | "banner" | "fullscreen" | "inline"
  payload: Record<string, unknown>
  priority?: number
  advanced?: boolean
}

export const CATEGORIES = [
  "Onboarding", "Engagement", "Monetisation", "Retention", "Updates", "Incidents", "Compliance", "Feedback", "Commerce", "Seasonal", "Ads",
] as const
export type Category = (typeof CATEGORIES)[number]

const p = (x: Omit<Preset, "priority"> & { priority?: number }): Preset => ({ priority: 50, ...x })

export const LIBRARY: Preset[] = [
  // ── Ads (native_ad: shown in an RConfigNativeAd("placement") slot) ────────────────
  p({ id: "ad-banner-upgrade", category: "Ads", title: "House ad — banner strip", description: "A one-line Pro upsell between feed sections; hide it for subscribers with a condition.", template: "native_ad", display: "inline",
    payload: { format: "banner", size: "standard", headline: "Go ad-free with Pro", cta_label: "Upgrade", cta_action: "premium", sponsored_label: "Ad" } }),
  p({ id: "ad-compact-crosspromo", category: "Ads", title: "Cross-promote your other app", description: "A list-row ad that blends into settings or feed rows.", template: "native_ad", display: "inline",
    payload: { format: "compact", size: "medium", headline: "Try Acme Notes", body: "Our note-taking app — free, syncs with this one.", cta_label: "Install", cta_action: "store:https://play.google.com/store/apps/details?id=com.example.notes", sponsored_label: "From the makers of this app" } }),
  p({ id: "ad-card-sponsor", category: "Ads", title: "Sponsored card", description: "An image card for a partner or sponsor, inside a feed.", template: "native_ad", display: "inline",
    payload: { format: "card", size: "large", headline: "Learn to code in 10 minutes a day", body: "Bite-size lessons from our partner. First month free.", image_url: "https://images.unsplash.com/photo-1498050108023-c5249f4df085?w=800&q=70", cta_label: "Start learning", cta_action: "https://example.com/learn", advertiser: "CodeBite", accent_color: "#1E6B52" } }),
  p({ id: "ad-media-seasonal", category: "Ads", title: "Seasonal hero", description: "A full-width image hero at the top of home during a sale.", template: "native_ad", display: "inline",
    payload: { format: "media", size: "wide", headline: "The winter sale is on", body: "Up to 60% off — this week only.", image_url: "https://images.unsplash.com/photo-1483985988355-763728e1935b?w=800&q=70", cta_label: "Shop now", cta_action: "deeplink:app://sale", sponsored_label: "Promoted" } }),
  p({ id: "ad-mrec", category: "Ads", title: "Medium rectangle (300×250)", description: "The classic in-content unit — sits in a feed or an article, centred on wide screens.", template: "native_ad", display: "inline",
    payload: { format: "card", size: "medium", headline: "Fresh picks for the weekend", image_url: "https://images.unsplash.com/photo-1607082348824-0a96f2a4b9da?w=800&q=70", cta_label: "Shop now", cta_action: "deeplink:app://sale", sponsored_label: "Sponsored", advertiser: "Acme Store" } }),
  p({ id: "ad-banner-large", category: "Ads", title: "Large banner (320×100)", description: "A taller strip with a line of body copy — more room to sell.", template: "native_ad", display: "inline",
    payload: { format: "banner", size: "large", headline: "Back up every photo automatically", body: "Free 15 GB with our cloud app.", cta_label: "Get it", cta_action: "store:https://play.google.com/store/apps/details?id=com.example.cloud", sponsored_label: "Ad", accent_color: "#0B57D0" } }),
  p({ id: "ad-leaderboard", category: "Ads", title: "Leaderboard (728×90)", description: "The wide tablet and desktop strip, centred on the page.", template: "native_ad", display: "inline",
    payload: { format: "banner", size: "leaderboard", headline: "Your whole team, one workspace", body: "Plan, chat and ship together — free for teams of five.", cta_label: "Try free", cta_action: "https://example.com/teams", sponsored_label: "Sponsored", advertiser: "TeamFlow" } }),
  p({ id: "ad-portrait-story", category: "Ads", title: "Portrait story (4:5)", description: "A tall, image-led unit between stories or reels.", template: "native_ad", display: "inline",
    payload: { format: "media", size: "portrait", headline: "Summer looks, 30% off", body: "New season styles, delivered free.", image_url: "https://images.unsplash.com/photo-1483985988355-763728e1935b?w=800&q=70", cta_label: "Shop the look", cta_action: "deeplink:app://summer", sponsored_label: "Promoted" } }),
  p({ id: "ad-card-local", category: "Ads", title: "Local offer", description: "Target one country or city with a partner's offer.", template: "native_ad", display: "inline",
    payload: { format: "card", size: "small", headline: "20% off your first order", body: "Fresh meals from local kitchens, delivered.", image_url: "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=800&q=70", cta_label: "Order now", cta_action: "https://example.com/food", advertiser: "FoodHop" } }),

  // ── Onboarding ──────────────────────────────────────────────────────────────
  p({ id: "welcome-tour", category: "Onboarding", title: "Welcome screen", description: "First-launch welcome with one clear next step.", template: "announcement", display: "fullscreen",
    payload: { title: "Welcome to Acme", body: "Plan, track and share in one place. Let's set up your first project.", cta_label: "Get started", cta_action: "deeplink:app://onboarding" } }),
  p({ id: "tip-swipe", category: "Onboarding", title: "Gesture tip", description: "Teach a hidden gesture once.", template: "onboarding_tip", display: "banner",
    payload: { title: "Swipe to archive", body: "Swipe any item left to archive it." } }),
  p({ id: "tip-search", category: "Onboarding", title: "Feature discovery", description: "Point at a feature new users miss.", template: "onboarding_tip", display: "banner",
    payload: { title: "Search everything", body: "Pull down on any list to search it." } }),
  p({ id: "permission-primer", category: "Onboarding", title: "Permission primer", description: "Explain why before the OS prompt — raises grant rates.", template: "announcement", display: "bottom_sheet",
    payload: { title: "Turn on notifications?", body: "We'll only tell you when an order ships or a payment needs attention.", cta_label: "Allow", cta_action: "deeplink:app://permissions/notifications" } }),
  p({ id: "profile-nudge", category: "Onboarding", title: "Complete your profile", description: "Nudge users with an incomplete profile.", template: "notification", display: "bottom_sheet",
    payload: { title: "Add a profile photo", body: "Profiles with a photo get 3× more replies.", cta_label: "Add photo", cta_action: "deeplink:app://profile/photo" } }),
  p({ id: "sign-in-benefits", category: "Onboarding", title: "Why sign in", description: "Explain the value of an account to guests.", template: "announcement", display: "dialog",
    payload: { title: "Keep your work safe", body: "Sign in to sync across devices and never lose a draft.", cta_label: "Sign in", cta_action: "deeplink:app://login" } }),

  // ── Engagement ──────────────────────────────────────────────────────────────
  p({ id: "feature-launch", category: "Engagement", title: "Feature launch", description: "Announce a headline feature with an image.", template: "announcement", display: "dialog",
    payload: { title: "Dark mode is here", body: "Every screen now follows your system theme automatically.", image_url: "https://picsum.photos/seed/rc1/600/300", cta_label: "Try it", cta_action: "deeplink:app://settings/theme" } }),
  p({ id: "whats-new-release", category: "Engagement", title: "What's new", description: "Release highlights after an update.", template: "whats_new", display: "dialog",
    payload: { version: "3.0", items: ["Redesigned home", "Home-screen widgets", "2× faster search"] } }),
  p({ id: "streak-reminder", category: "Engagement", title: "Streak reminder", description: "Keep a daily habit going.", template: "notification", display: "banner",
    payload: { title: "Keep your 7-day streak", body: "One lesson today keeps it alive.", cta_label: "Continue", cta_action: "deeplink:app://lesson/next" } }),
  p({ id: "invite-friends", category: "Engagement", title: "Invite friends", description: "Referral ask with a reward.", template: "promo_offer", display: "bottom_sheet",
    payload: { headline: "Give a month, get a month", body: "Invite a friend — you both get a month of Pro.", cta_label: "Invite", cta_action: "deeplink:app://referral" } }),
  p({ id: "event-live", category: "Engagement", title: "Live event", description: "Something is happening right now.", template: "notification", display: "banner",
    payload: { title: "Live now: Q&A with the team", body: "Join and ask anything.", cta_label: "Join", cta_action: "url:https://example.com/live" } }),
  p({ id: "content-drop", category: "Engagement", title: "New content", description: "Fresh content worth opening the app for.", template: "notification", display: "bottom_sheet",
    payload: { title: "12 new recipes this week", body: "Quick dinners under 20 minutes.", cta_label: "Browse", cta_action: "deeplink:app://recipes/new" } }),

  // ── Monetisation ────────────────────────────────────────────────────────────
  p({ id: "pro-upsell", category: "Monetisation", title: "Pro upsell", description: "Benefit list + price, opens your paywall.", template: "paywall_upsell", display: "bottom_sheet",
    payload: { headline: "Go further with Pro", benefits: ["Unlimited projects", "Offline access", "Priority support"], price_text: "₹299 / month · cancel anytime", cta_label: "Start free trial", cta_action: "premium" } }),
  p({ id: "limit-reached", category: "Monetisation", title: "Free limit reached", description: "Upsell at the moment of need.", template: "paywall_upsell", display: "dialog",
    payload: { headline: "You've used all 3 free projects", benefits: ["Unlimited projects", "Team sharing"], price_text: "From ₹199 / month", cta_label: "Upgrade", cta_action: "premium" } }),
  p({ id: "trial-ending", category: "Monetisation", title: "Trial ending", description: "Two days before a trial ends.", template: "notification", display: "bottom_sheet",
    payload: { title: "Your trial ends in 2 days", body: "Keep Pro features — no interruption.", cta_label: "Keep Pro", cta_action: "premium" } }),
  p({ id: "annual-switch", category: "Monetisation", title: "Switch to annual", description: "Move monthly subscribers to annual.", template: "promo_offer", display: "dialog",
    payload: { headline: "Save 40% with annual", body: "Same Pro, billed once a year.", cta_label: "Switch to annual", cta_action: "premium" } }),
  p({ id: "winback-offer", category: "Monetisation", title: "Win-back offer", description: "For lapsed subscribers.", template: "promo_offer", display: "dialog",
    payload: { headline: "We miss you — 50% off", body: "Come back to Pro for half price, first 3 months.", offer_code: "COMEBACK50", expires_at: "in 7 days", cta_label: "Claim offer", cta_action: "premium" } }),
  p({ id: "remove-ads", category: "Monetisation", title: "Remove ads", description: "Offer an ad-free tier.", template: "paywall_upsell", display: "bottom_sheet",
    payload: { headline: "Enjoy it ad-free", benefits: ["No ads, ever", "Support the developers"], price_text: "One-time ₹149", cta_label: "Remove ads", cta_action: "premium" } }),

  // ── Retention ───────────────────────────────────────────────────────────────
  p({ id: "comeback", category: "Retention", title: "Welcome back", description: "Returning after a long break.", template: "announcement", display: "dialog",
    payload: { title: "Welcome back!", body: "Here's what changed while you were away.", cta_label: "Show me", cta_action: "deeplink:app://whats-new" } }),
  p({ id: "unfinished", category: "Retention", title: "Unfinished task", description: "Pick up where they left off.", template: "notification", display: "banner",
    payload: { title: "Finish your draft?", body: "You have an unsent draft from yesterday.", cta_label: "Open", cta_action: "deeplink:app://drafts" } }),
  p({ id: "cancel-save", category: "Retention", title: "Before you cancel", description: "Offer a pause instead of a cancellation.", template: "promo_offer", display: "dialog",
    payload: { headline: "Pause instead?", body: "Pause your plan for up to 3 months and keep your data.", cta_label: "Pause my plan", cta_action: "deeplink:app://subscription/pause" } }),
  p({ id: "milestone", category: "Retention", title: "Milestone celebration", description: "Celebrate progress.", template: "announcement", display: "dialog",
    payload: { title: "100 workouts! 🎉", body: "You're in the top 5% of members this year.", cta_label: "Share", cta_action: "deeplink:app://share/milestone" } }),

  // ── Updates ─────────────────────────────────────────────────────────────────
  p({ id: "soft-update", category: "Updates", title: "Optional update", description: "Recommend updating, dismissible.", template: "update_available", display: "dialog",
    payload: { forced: false, release_notes: "Faster sync, offline mode and 30 bug fixes.", current_version: "2.3.1", store_url: "https://play.google.com/store/apps/details?id=com.example.app" } }),
  p({ id: "forced-update", category: "Updates", title: "Required update", description: "Block old versions (target with a max app version).", template: "update_available", display: "fullscreen", advanced: true,
    payload: { forced: true, release_notes: "This version is no longer supported. Update to keep using the app.", store_url: "https://play.google.com/store/apps/details?id=com.example.app" }, priority: 100 }),
  p({ id: "beta-invite", category: "Updates", title: "Beta programme", description: "Recruit beta testers.", template: "announcement", display: "bottom_sheet",
    payload: { title: "Try features first", body: "Join the beta and help shape what ships next.", cta_label: "Join beta", cta_action: "url:https://example.com/beta" } }),
  p({ id: "deprecation", category: "Updates", title: "Feature retiring", description: "Warn before removing something.", template: "information", display: "banner",
    payload: { title: "Classic view retires on 1 March", body: "Export anything you need before then.", severity: "warning" } }),

  // ── Incidents ───────────────────────────────────────────────────────────────
  p({ id: "outage-major", category: "Incidents", title: "Major outage", description: "Kill-switch-style incident banner.", template: "incident_outage", display: "banner", priority: 95,
    payload: { severity: "major", title: "Payments are delayed", body: "We're fixing an issue with card payments. Your money is safe.", status_url: "https://status.example.com" } }),
  p({ id: "degraded", category: "Incidents", title: "Degraded performance", description: "Slowness, not an outage.", template: "incident_outage", display: "banner", priority: 90,
    payload: { severity: "warning", title: "Sync is slower than usual", body: "Changes may take a few minutes to appear on other devices." } }),
  p({ id: "maintenance-window", category: "Incidents", title: "Planned maintenance", description: "Full-screen during a maintenance window.", template: "maintenance", display: "fullscreen", priority: 99, advanced: true,
    payload: { title: "Back shortly", body: "We're upgrading our servers. This usually takes 20 minutes.", window_start: "02:00", window_end: "02:20 UTC" } }),
  p({ id: "maintenance-heads-up", category: "Incidents", title: "Maintenance heads-up", description: "Warn a day before.", template: "information", display: "banner",
    payload: { title: "Scheduled maintenance tonight", body: "Sync may pause between 2 and 3 AM.", severity: "info" } }),
  p({ id: "resolved", category: "Incidents", title: "Incident resolved", description: "Close the loop after an outage.", template: "information", display: "banner",
    payload: { title: "All systems normal", body: "Payments are working again. Sorry for the trouble.", severity: "info" } }),

  // ── Compliance ──────────────────────────────────────────────────────────────
  p({ id: "privacy-update", category: "Compliance", title: "Privacy policy update", description: "Requires acknowledgement.", template: "policy_update", display: "fullscreen",
    payload: { title: "We've updated our privacy policy", summary: "We now explain how long we keep data and how to delete it.", effective_at: "1 Jan 2027", policy_url: "https://example.com/privacy" } }),
  p({ id: "terms-update", category: "Compliance", title: "Terms of service", description: "New terms with an effective date.", template: "policy_update", display: "dialog",
    payload: { title: "Our terms are changing", summary: "Clearer refund rules and a new dispute process.", effective_at: "15 Feb 2027", policy_url: "https://example.com/terms" } }),
  p({ id: "eu-vat", category: "Compliance", title: "EU pricing notice", description: "Region-targeted legal notice.", template: "geo_notice", display: "bottom_sheet",
    payload: { title: "Prices now include VAT", body: "From 1 March, prices shown include local VAT.", regions: ["EU", "UK"] } }),
  p({ id: "age-notice", category: "Compliance", title: "Age requirement", description: "Regional age rules.", template: "geo_notice", display: "dialog",
    payload: { title: "You must be 16 or older", body: "Local law requires parental consent for younger users.", regions: ["EU"] } }),
  p({ id: "data-export", category: "Compliance", title: "Download your data", description: "Point users at data rights.", template: "information", display: "banner",
    payload: { title: "Your data, your copy", body: "Settings → Privacy → Download my data.", severity: "info" } }),

  // ── Feedback ────────────────────────────────────────────────────────────────
  p({ id: "nps", category: "Feedback", title: "NPS survey", description: "0–10 recommend score.", template: "survey_nps", display: "bottom_sheet",
    payload: { question: "How likely are you to recommend us to a friend?", follow_up: "Takes one tap.", scale_min: 0, scale_max: 10 } }),
  p({ id: "csat", category: "Feedback", title: "Satisfaction (1–5)", description: "Short CSAT after a task.", template: "survey_nps", display: "bottom_sheet",
    payload: { question: "How was your checkout?", scale_min: 1, scale_max: 5 } }),
  p({ id: "rate-after-win", category: "Feedback", title: "Rating after success", description: "Ask for a review after a happy moment.", template: "rating_prompt", display: "dialog",
    payload: { title: "Enjoying the app?", body: "A quick rating helps others find us.", store_url: "https://play.google.com/store/apps/details?id=com.example.app" } }),
  p({ id: "feature-vote", category: "Feedback", title: "Vote on the roadmap", description: "Send engaged users to a feedback board.", template: "notification", display: "bottom_sheet",
    payload: { title: "What should we build next?", body: "Vote on the roadmap — it takes a minute.", cta_label: "Vote", cta_action: "url:https://example.com/roadmap" } }),

  // ── Commerce ────────────────────────────────────────────────────────────────
  p({ id: "free-shipping", category: "Commerce", title: "Free shipping banner", description: "Threshold promotion.", template: "information", display: "banner",
    payload: { title: "Free shipping over ₹499", body: "Today only, on every order.", severity: "info" } }),
  p({ id: "cart-reminder", category: "Commerce", title: "Abandoned cart", description: "Items still in the cart.", template: "notification", display: "bottom_sheet",
    payload: { title: "Still thinking it over?", body: "Your cart is saved — prices are held for 24 hours.", cta_label: "View cart", cta_action: "deeplink:app://cart" } }),
  p({ id: "order-shipped", category: "Commerce", title: "Order shipped", description: "Transactional update.", template: "notification", display: "bottom_sheet",
    payload: { title: "Your order has shipped", body: "It's on the way — arriving Thursday.", cta_label: "Track order", cta_action: "deeplink:app://orders/latest" } }),
  p({ id: "flash-sale", category: "Commerce", title: "Flash sale", description: "Time-boxed discount with a code.", template: "promo_offer", display: "dialog",
    payload: { headline: "Flash sale: 2 hours only", body: "30% off everything in the app.", offer_code: "FLASH30", expires_at: "in 2 hours", cta_label: "Shop now", cta_action: "deeplink:app://shop" } }),

  // ── Seasonal ────────────────────────────────────────────────────────────────
  p({ id: "festive", category: "Seasonal", title: "Festive offer", description: "Holiday campaign.", template: "promo_offer", display: "dialog",
    payload: { headline: "Festive offer: 40% off", body: "Celebrate with a year of Pro.", offer_code: "FESTIVE40", expires_at: "31 Dec", cta_label: "Claim offer", cta_action: "premium" } }),
  p({ id: "new-year", category: "Seasonal", title: "New year goals", description: "January re-engagement.", template: "announcement", display: "dialog",
    payload: { title: "New year, new goals", body: "Set three goals for 2027 — we'll help you keep them.", cta_label: "Set goals", cta_action: "deeplink:app://goals" } }),
  p({ id: "anniversary", category: "Seasonal", title: "App anniversary", description: "Celebrate with your users.", template: "announcement", display: "bottom_sheet",
    payload: { title: "We're 5 today!", body: "Thank you for being here. Here's a gift: 1 month of Pro.", cta_label: "Open gift", cta_action: "premium" } }),
]

/** Experiment recipes — what to test, how to split, which goal event to count. */
export type Recipe = { id: string; title: string; hypothesis: string; parameter: string; control: string; treatment: string; goal: string }

export const RECIPES: Recipe[] = [
  { id: "cta-copy", title: "Call-to-action copy", hypothesis: "Urgent copy converts more than neutral copy.", parameter: "cta_copy", control: "Buy now", treatment: "Get it today", goal: "purchase" },
  { id: "paywall-price-anchor", title: "Price anchoring", hypothesis: "Showing the annual saving lifts trial starts.", parameter: "paywall_subtitle", control: "₹299 / month", treatment: "₹299 / month — save 40% yearly", goal: "trial_start" },
  { id: "onboarding-length", title: "Onboarding length", hypothesis: "A 2-step onboarding completes more often than 4 steps.", parameter: "onboarding_steps", control: "4", treatment: "2", goal: "onboarding_complete" },
  { id: "free-limit", title: "Free-tier limit", hypothesis: "A limit of 5 instead of 3 raises paid conversion via engagement.", parameter: "free_project_limit", control: "3", treatment: "5", goal: "purchase" },
  { id: "push-timing", title: "Reminder timing", hypothesis: "Evening reminders return more users than morning ones.", parameter: "reminder_hour", control: "9", treatment: "19", goal: "session_start" },
  { id: "rating-moment", title: "Rating prompt moment", hypothesis: "Asking after a success gets more 5-star ratings.", parameter: "rating_trigger", control: "app_open", treatment: "task_complete", goal: "rating_submitted" },
  { id: "checkout-steps", title: "One-page checkout", hypothesis: "Single-page checkout completes more orders.", parameter: "checkout_layout", control: "multi_step", treatment: "single_page", goal: "purchase" },
  { id: "home-feed", title: "Home layout", hypothesis: "A personalised feed beats the category grid.", parameter: "home_layout", control: "grid", treatment: "feed", goal: "item_open" },
]
