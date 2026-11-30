/**
 * The public-page footer (sign-in, pricing), in the shape of mobilebytesensei.com's: brand and
 * company details on the left, link columns on the right, legal line underneath. Pure markup, so a
 * client page can render it too. Brand icons are inline SVG — the subset icon font has no logos.
 */

export const GITHUB_URL = "https://github.com/MobileByteLabs/kmp-remote-config"
const MBS = "https://mobilebytesensei.com"

const COLUMNS: { title: string; links: { label: string; href: string }[] }[] = [
  {
    title: "Product",
    links: [
      { label: "Pricing", href: "/pricing" },
      { label: "Documentation", href: "/docs" },
      { label: "Template library", href: "/community" },
      { label: "Releases", href: `${GITHUB_URL}/releases` },
      { label: "Sign in", href: "/auth/login" },
    ],
  },
  {
    title: "Developers",
    links: [
      { label: "Kotlin Multiplatform", href: "/docs#/quickstart-kmp" },
      { label: "Android & iOS", href: "/docs#/quickstart-android" },
      { label: "Server SDK", href: "/docs#/server" },
      { label: "REST API", href: "/docs#/rest-api" },
      { label: "MCP for AI agents", href: "/docs#/mcp" },
      { label: "Source on GitHub", href: GITHUB_URL },
    ],
  },
  {
    title: "Company",
    links: [
      { label: "Mobile Byte Sensei", href: MBS },
      { label: "About", href: `${MBS}/about` },
      { label: "Products", href: `${MBS}/products` },
      { label: "PayCraft", href: `${MBS}/products/paycraft` },
      { label: "Contact", href: `${MBS}/contact` },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy", href: `${MBS}/legal/privacy` },
      { label: "Terms", href: `${MBS}/legal/terms` },
      { label: "Refunds", href: `${MBS}/legal/refunds` },
      { label: "Security", href: `${MBS}/legal/security` },
      { label: "Cookies", href: `${MBS}/legal/cookies` },
    ],
  },
]

function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.29-1.69-1.29-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.68 0-1.25.45-2.28 1.19-3.08-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.08 0 4.41-2.7 5.38-5.27 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  )
}

function LinkedInIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
      <path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9.75h4v11.75H3V9.75Zm6.5 0h3.83v1.6h.06c.53-1.01 1.84-2.08 3.79-2.08 4.05 0 4.8 2.67 4.8 6.13v6.1h-4v-5.4c0-1.29-.02-2.95-1.8-2.95-1.8 0-2.08 1.4-2.08 2.86v5.49h-4V9.75Z" />
    </svg>
  )
}

function MailIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
    </svg>
  )
}

const SOCIAL = [
  { label: "rconfig on GitHub", href: GITHUB_URL, icon: <GitHubIcon /> },
  { label: "Mobile Byte Sensei on LinkedIn", href: "https://www.linkedin.com/company/mobilebytesensei", icon: <LinkedInIcon /> },
  { label: "Email hello@mobilebytesensei.com", href: "mailto:hello@mobilebytesensei.com", icon: <MailIcon /> },
]

const external = (href: string) => href.startsWith("http") || href.startsWith("mailto:")

export function SiteFooter() {
  return (
    <footer className="border-t border-outline_variant bg-surface_variant/40 text-on_surface" data-testid="site-footer">
      <div className="mx-auto grid max-w-6xl gap-12 px-6 py-14 lg:grid-cols-[1.3fr_2fr]">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary font-mono text-sm font-bold text-on_primary">rc</div>
            <span className="font-headline text-lg font-bold tracking-tight">rconfig</span>
            <span className="text-sm text-secondary">by Mobile Byte Sensei</span>
          </div>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-secondary">
            Remote config, experiments and server-driven UI for every Kotlin Multiplatform target — and
            for Android, iOS, desktop, web and your backend.
          </p>

          <address className="mt-6 text-sm not-italic leading-relaxed text-secondary">
            <span className="block font-semibold text-on_surface">Registered office</span>
            Mobilebytesensei Private Limited<br />
            H.No. C-42/2, Street No. 3, Near Mother Dairy<br />
            Bhajanpura, Gamri Extension<br />
            North East Delhi, Delhi 110053, India<br />
            GSTIN 07AATCM7907Q1ZE
          </address>

          <ul className="mt-6 flex gap-3">
            {SOCIAL.map((s) => (
              <li key={s.label}>
                <a href={s.href} aria-label={s.label} title={s.label}
                  target={s.href.startsWith("http") ? "_blank" : undefined} rel="noopener noreferrer"
                  className="flex h-11 w-11 items-center justify-center rounded-lg border border-outline_variant bg-surface text-on_surface transition-colors hover:border-outline hover:bg-surface_variant">
                  {s.icon}
                </a>
              </li>
            ))}
          </ul>
        </div>

        <nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-4">
          {COLUMNS.map((c) => (
            <div key={c.title}>
              <h2 className="text-sm font-semibold">{c.title}</h2>
              <ul className="mt-4 space-y-3">
                {c.links.map((l) => (
                  <li key={l.label}>
                    <a href={l.href} target={external(l.href) && !l.href.startsWith("mailto:") ? "_blank" : undefined}
                      rel={external(l.href) ? "noopener noreferrer" : undefined}
                      className="text-sm text-secondary transition-colors hover:text-on_surface">
                      {l.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="border-t border-outline_variant">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-6 py-5 text-xs text-secondary sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} Mobilebytesensei Private Limited. All rights reserved.</p>
          <p>rconfig is open source under the Apache 2.0 licence.</p>
        </div>
      </div>
    </footer>
  )
}
