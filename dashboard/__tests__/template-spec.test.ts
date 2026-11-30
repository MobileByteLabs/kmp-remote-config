import { TEMPLATE_SAMPLES, templateSpec } from "@/lib/template-spec"

describe("templateSpec", () => {
  it("covers every rendering builtin with sample copy", () => {
    expect(Object.keys(TEMPLATE_SAMPLES).sort()).toEqual([
      "announcement", "geo_notice", "incident_outage", "information", "maintenance", "native_ad", "notification", "onboarding_tip",
      "paywall_upsell", "policy_update", "promo_offer", "rating_prompt", "survey_nps", "update_available", "whats_new",
    ])
    for (const [t, s] of Object.entries(TEMPLATE_SAMPLES)) expect(templateSpec(t, s.payload).title).toBeTruthy()
  })

  it("matches the Compose bodies' fields and fallbacks", () => {
    expect(templateSpec("announcement", {})).toMatchObject({ eyebrow: "New feature", title: "Announcement", primary: "Got it", secondary: "Not now" })
    expect(templateSpec("notification", { title: "T" }).eyebrow).toBe("Notice")
    expect(templateSpec("update_available", { forced: true }).secondary).toBeUndefined()
    expect(templateSpec("paywall_upsell", { benefits: ["a", "b"] }).items).toEqual(["a", "b"])
    expect(templateSpec("survey_nps", { scale_min: 1, scale_max: 5 }).scale).toEqual([1, 5])
    expect(templateSpec("incident_outage", { severity: "critical" }).tone).toBe("critical")
    expect(templateSpec("whats_new", { version: "3.0" }).title).toBe("Version 3.0")
  })

  it("drops the dismiss action on non-dismissible configs", () => {
    expect(templateSpec("announcement", {}, false).secondary).toBeUndefined()
  })
})
