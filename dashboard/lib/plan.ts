/**
 * Plans (migration 053). The database enforces the app limit on every creation path; this file
 * holds what the dashboard shows about it — the plan table and the message for a refused create.
 */

export type PlanId = "free" | "pro" | "team" | "enterprise"

export type Plan = {
  id: PlanId
  name: string
  /** Monthly price in USD; null = talk to us. */
  priceUsd: number | null
  /** Apps a user may own; null = unlimited. Mirrors SQL plan_app_limit. */
  appLimit: number | null
  blurb: string
  support: string
  cta: { label: string; href: string }
  highlight?: boolean
}

const UPGRADE = (plan: string) =>
  `mailto:hello@mobilebytesensei.com?subject=${encodeURIComponent(`rconfig ${plan} plan`)}`

/** Every plan has every feature; plans differ in how many apps you own and the support you get. */
export const PLANS: Plan[] = [
  {
    id: "free", name: "Free", priceUsd: 0, appLimit: 5,
    blurb: "For side projects and trying it in production.",
    support: "Community support",
    cta: { label: "Start free", href: "/auth/login" },
  },
  {
    id: "pro", name: "Pro", priceUsd: 19, appLimit: 25,
    blurb: "For indie developers and studios shipping several apps.",
    support: "Email support, next business day",
    cta: { label: "Upgrade to Pro", href: UPGRADE("Pro") },
    highlight: true,
  },
  {
    id: "team", name: "Team", priceUsd: 49, appLimit: null,
    blurb: "For teams running a portfolio of apps.",
    support: "Priority support, same business day",
    cta: { label: "Upgrade to Team", href: UPGRADE("Team") },
  },
  {
    id: "enterprise", name: "Enterprise", priceUsd: null, appLimit: null,
    blurb: "For regulated or high-scale deployments.",
    support: "SLA, SSO and a dedicated region",
    cta: { label: "Contact sales", href: UPGRADE("Enterprise") },
  },
]

/**
 * The friendly message for a create refused by the plan limit (053 raises check_violation 23514
 * with a message starting "plan limit:"), or null for any other error.
 */
export function planLimitMessage(error: { code?: string; message?: string } | null): string | null {
  if (!error || error.code !== "23514" || !(error.message ?? "").startsWith("plan limit:")) return null
  const m = /includes (\d+) app/.exec(error.message ?? "")
  const n = m ? m[1] : "its"
  return `Your plan includes ${n} apps and you already own ${n}. Upgrade on the Pricing page to add more.`
}
