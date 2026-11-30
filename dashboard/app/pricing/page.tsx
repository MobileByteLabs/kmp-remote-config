// Public, static content — no session read — but Cloudflare Pages still needs the opt-in for any
// route the build cannot prove static.
export const runtime = "edge"

import type { Metadata } from "next"
import { PLANS } from "@/lib/plan"
import { GITHUB_URL, SiteFooter } from "@/components/SiteFooter"

export const metadata: Metadata = {
  title: "Pricing · rconfig",
  description: "Free for 5 apps with every feature. Remote config, experiments and server-driven UI for Kotlin Multiplatform.",
}

/** Included on EVERY plan — plans differ only in how many apps you own and the support you get. */
const INCLUDED = [
  "Typed parameters, named conditions and custom signals",
  "dev, staging and prod environments with promote",
  "Publish, immutable versions and one-click rollback",
  "Staged rollout and realtime updates",
  "A/B and multi-armed bandit experiments",
  "14 UI templates — paywalls, update prompts, surveys — and native ads",
  "Server-only parameters and the Node and JVM server SDKs",
  "Team roles, invitations and an audit log",
  "Webhooks and Slack, Discord, Teams, Google Chat, Telegram and WhatsApp alerts",
  "CLI, REST API and an MCP server for AI agents",
]

/** Why rconfig when Firebase Remote Config costs nothing. Claims kept to what each product documents. */
const COMPARISON: { topic: string; rconfig: string; firebase: string }[] = [
  {
    topic: "Kotlin Multiplatform",
    rconfig: "One official SDK for Android, iOS, desktop JVM, web (JS and Wasm), Linux, Windows and macOS.",
    firebase: "No official Kotlin Multiplatform SDK.",
  },
  {
    topic: "Server-driven UI",
    rconfig: "Paywalls, update prompts, surveys and native ads are published like any config value.",
    firebase: "Values only. In-app messages are a separate product (In-App Messaging).",
  },
  {
    topic: "Environments",
    rconfig: "dev, staging and prod inside one product, with promote between them.",
    firebase: "One template per project — a separate project per environment.",
  },
  {
    topic: "Experiments",
    rconfig: "A/B and multi-armed bandit, built in. No analytics SDK required.",
    firebase: "A/B Testing requires Google Analytics.",
  },
  {
    topic: "Backends",
    rconfig: "Server-only parameters in the same project, evaluated by Node and JVM server SDKs.",
    firebase: "A separate server template.",
  },
  {
    topic: "Ownership",
    rconfig: "Open source under Apache 2.0 — run the whole control plane yourself if you need to.",
    firebase: "Proprietary, on Google Cloud only.",
  },
]

const FAQ: { q: string; a: string }[] = [
  {
    q: "Firebase Remote Config is free. Why pay?",
    a: "You may not need to: 5 apps with every feature is free. You pay when you run more apps than that or want guaranteed support — never to unlock a feature.",
  },
  {
    q: "What counts as an app?",
    a: "One product, however many platforms it ships on. Android, iOS, desktop and web builds of the same product are one app. Apps you are only a member of do not count — only the ones you own.",
  },
  {
    q: "What happens at the limit?",
    a: "Everything you have keeps working. Creating one more app is refused with a link here until you upgrade or remove an app.",
  },
  {
    q: "How do I pay?",
    a: "Email us from your account address and we activate the plan within one business day. Prices are in USD, excluding taxes; customers in India are invoiced in INR with GST.",
  },
  {
    q: "Can I self-host?",
    a: "Yes. The SDKs, backend and dashboard are open source under Apache 2.0. Enterprise adds a managed dedicated region, SSO and an SLA if you would rather not run it.",
  },
]

const price = (usd: number | null) => (usd === null ? "Custom" : usd === 0 ? "$0" : `$${usd}`)
const apps = (n: number | null) => (n === null ? "Unlimited apps" : `Up to ${n} apps`)

export default function PricingPage() {
  return (
    <>
      <header className="border-b border-outline_variant bg-surface">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <a href="/auth/login" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary font-mono text-sm font-bold text-on_primary">rc</span>
            <span className="font-headline text-lg font-bold tracking-tight">rconfig</span>
          </a>
          <nav aria-label="Main" className="flex items-center gap-6 text-sm font-medium text-secondary">
            <a href="/docs" className="hover:text-on_surface">Docs</a>
            <a href="/pricing" aria-current="page" className="text-on_surface">Pricing</a>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="hidden hover:text-on_surface sm:inline">GitHub</a>
            <a href="/auth/login" className="rounded-md bg-on_surface px-3.5 py-2 text-surface hover:opacity-90">Sign in</a>
          </nav>
        </div>
      </header>

      <main className="bg-surface">
        <section className="mx-auto max-w-6xl px-6 pb-10 pt-16 text-center">
          <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">Every feature. Every plan.</h1>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-secondary">
            Free for your first 5 apps. You pay for more apps and faster support — never to unlock a feature.
          </p>
        </section>

        <section aria-label="Plans" className="mx-auto grid max-w-6xl gap-5 px-6 sm:grid-cols-2 lg:grid-cols-4">
          {PLANS.map((p) => (
            <div key={p.id} data-testid={`plan-${p.id}`}
              className={`flex flex-col rounded-xl border bg-surface p-6 ${p.highlight ? "border-primary shadow-lg ring-1 ring-primary" : "border-outline_variant"}`}>
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-lg font-bold">{p.name}</h2>
                {p.highlight && <span className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-on_primary">Popular</span>}
              </div>
              <p className="mt-1 text-sm text-secondary">{p.blurb}</p>
              <p className="mt-6 flex items-baseline gap-1">
                <span className="font-display text-4xl font-bold tracking-tight">{price(p.priceUsd)}</span>
                {p.priceUsd !== null && p.priceUsd > 0 && <span className="text-sm text-secondary">/ month</span>}
              </p>
              <ul className="mt-6 space-y-2 text-sm">
                <li className="font-semibold">{apps(p.appLimit)}</li>
                <li className="text-secondary">Every feature</li>
                <li className="text-secondary">{p.support}</li>
              </ul>
              <a href={p.cta.href}
                className={`mt-auto block rounded-md px-4 py-2.5 text-center text-sm font-semibold transition-colors ${p.highlight ? "bg-primary text-on_primary hover:opacity-90" : "border border-outline hover:bg-surface_variant"}`}
                style={{ marginTop: "1.75rem" }}>
                {p.cta.label}
              </a>
            </div>
          ))}
        </section>
        <p className="mx-auto mt-4 max-w-6xl px-6 text-center text-xs text-secondary">
          Prices in USD, excluding taxes. Customers in India are invoiced in INR with GST.
        </p>

        <section aria-labelledby="included" className="mx-auto mt-20 max-w-6xl px-6">
          <h2 id="included" className="font-headline text-2xl font-bold tracking-tight">Included on every plan</h2>
          <ul className="mt-6 grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
            {INCLUDED.map((f) => (
              <li key={f} className="flex gap-2.5">
                <span className="mt-0.5 text-primary" aria-hidden>✓</span>
                <span>{f}</span>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="compare" className="mx-auto mt-20 max-w-6xl px-6">
          <h2 id="compare" className="font-headline text-2xl font-bold tracking-tight">Already on Firebase Remote Config?</h2>
          <p className="mt-2 max-w-2xl text-sm text-secondary">
            It is free and it works. rconfig is for when you ship beyond Android and iOS, want UI and experiments
            in the same publish, or want to own the stack. Import a Firebase template with{" "}
            <code className="rounded bg-surface_variant px-1 py-0.5 font-mono text-xs">rconfig import --firebase</code>.
          </p>
          <div className="mt-6 overflow-x-auto rounded-xl border border-outline_variant">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-surface_variant/60 text-xs uppercase tracking-wide text-secondary">
                <tr><th className="px-5 py-3"> </th><th className="px-5 py-3">rconfig</th><th className="px-5 py-3">Firebase Remote Config</th></tr>
              </thead>
              <tbody className="divide-y divide-outline_variant">
                {COMPARISON.map((r) => (
                  <tr key={r.topic}>
                    <th scope="row" className="px-5 py-4 align-top font-semibold">{r.topic}</th>
                    <td className="px-5 py-4 align-top">{r.rconfig}</td>
                    <td className="px-5 py-4 align-top text-secondary">{r.firebase}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="faq" className="mx-auto mb-24 mt-20 max-w-3xl px-6">
          <h2 id="faq" className="font-headline text-2xl font-bold tracking-tight">Questions</h2>
          <dl className="mt-6 divide-y divide-outline_variant">
            {FAQ.map((f) => (
              <div key={f.q} className="py-5">
                <dt className="font-semibold">{f.q}</dt>
                <dd className="mt-2 text-sm leading-relaxed text-secondary">{f.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
      <SiteFooter />
    </>
  )
}
