"use client"

import { useEffect, useState } from "react"
import { createClient } from "@/lib/supabase-browser"
import { startGoogleSignIn } from "@/lib/sign-in"
import { GITHUB_URL, SiteFooter } from "@/components/SiteFooter"

/**
 * Clear stale Supabase auth artifacts before starting a fresh OAuth flow.
 *
 * Past failed flows (cancelled at Google, a network blip during PKCE exchange, stale
 * verifier cookies from an older @supabase/ssr) can leave the browser holding cookies and
 * localStorage keys that supabase-js still treats as current. Mixed into a new request,
 * GoTrue rejects with {"message":"Bad request"}.
 *
 * Safe unconditionally — nobody benefits from landing on the login page with a session
 * intact.
 */
function purgeStaleSupabaseAuthState() {
  if (typeof window === "undefined") return
  try {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("sb-") || k.startsWith("supabase.")) localStorage.removeItem(k)
    }
    for (const k of Object.keys(sessionStorage)) {
      if (k.startsWith("sb-") || k.startsWith("supabase.")) sessionStorage.removeItem(k)
    }
    document.cookie
      .split(";")
      .map((c) => c.trim().split("=")[0])
      .filter((n) => n.startsWith("sb-") || n.startsWith("supabase-"))
      .forEach((name) => {
        document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`
        document.cookie = `${name}=; Path=/; Domain=${location.hostname}; Expires=Thu, 01 Jan 1970 00:00:00 GMT`
      })
  } catch {
    // localStorage throws in private mode / strict-cookie browsers — ignore.
  }
}

function GoogleIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
    </svg>
  )
}

/** What the product actually does, in the words the dashboard itself uses. */
const CAPABILITIES = [
  {
    icon: "tune",
    title: "Typed parameters",
    body: "Booleans, numbers, strings and JSON with declared types and in-app defaults.",
  },
  {
    icon: "rule",
    title: "Named conditions",
    body: "Describe an audience once and reuse it. Edit the rule, every parameter follows.",
  },
  {
    icon: "rocket_launch",
    title: "Staged rollout",
    body: "Ship to a stable slice. Raising the percentage only ever adds devices.",
  },
  {
    icon: "history",
    title: "Publish & rollback",
    body: "Nothing reaches a device until you publish. Every revision is immutable.",
  },
]

export default function LoginPage() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    purgeStaleSupabaseAuthState()
    const p = new URLSearchParams(window.location.search).get("error")
    if (p) setError(p)
  }, [])

  async function signIn() {
    setBusy(true)
    setError(null)
    const res = await startGoogleSignIn(createClient, window.location.origin)
    if (!res.ok) {
      // Re-enable on EVERY failure. The previous version only reset `busy` for a returned
      // error, so a THROWN one — which is what a bundle missing its Supabase config
      // produces — left the button disabled on "Redirecting to Google…" permanently.
      setError(res.error ?? "Sign-in failed to start.")
      setBusy(false)
    }
    // On success the browser is already navigating to Google; leaving the button disabled is
    // correct there, because a second click would start a competing PKCE flow.
  }

  return (
    <>
    <main className="flex min-h-screen flex-col lg:flex-row">
      {/* Brand half. Hidden below lg rather than stacked: on a phone it would push the one
          control anyone came here for below the fold. */}
      <section className="hidden flex-1 flex-col justify-between bg-primary p-12 text-on_primary lg:flex">
        <div className="flex items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-on_primary/15 font-mono text-sm font-bold tracking-tight">
              rc
            </div>
            <span className="font-headline text-xl font-bold tracking-tight">rconfig</span>
          </div>
          <nav aria-label="Product" className="flex items-center gap-5 text-sm font-medium text-on_primary/80">
            <a href="/docs" className="hover:text-on_primary">Docs</a>
            <a href="/pricing" className="hover:text-on_primary">Pricing</a>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" data-testid="login-github"
              className="inline-flex items-center gap-1.5 rounded-md border border-on_primary/25 px-2.5 py-1 hover:border-on_primary/60 hover:text-on_primary">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
                <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.29-1.69-1.29-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.68 0-1.25.45-2.28 1.19-3.08-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.08 0 4.41-2.7 5.38-5.27 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
              </svg>
              GitHub
            </a>
          </nav>
        </div>

        <div className="max-w-md">
          <h1 className="font-display text-4xl font-bold leading-tight tracking-tight">
            Change your app&apos;s behaviour without shipping a release.
          </h1>
          <p className="mt-4 text-on_primary/80">
            A remote-config control plane for Kotlin Multiplatform — typed parameters, audience
            targeting and staged rollout, with a publish step so nothing reaches a device by
            accident.
          </p>

          <ul className="mt-10 space-y-5">
            {CAPABILITIES.map((c) => (
              <li key={c.title} className="flex gap-3">
                <span className="material-symbols-outlined mt-0.5 text-[20px] text-on_primary/70" aria-hidden>
                  {c.icon}
                </span>
                <div>
                  <p className="text-sm font-semibold">{c.title}</p>
                  <p className="mt-0.5 text-sm text-on_primary/70">{c.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs text-on_primary/60">
          Open source under Apache 2.0 ·{" "}
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="font-mono underline decoration-on_primary/30 underline-offset-2 hover:text-on_primary">
            github.com/MobileByteLabs/kmp-remote-config
          </a>
        </p>
      </section>

      {/* Sign-in half. */}
      <section className="flex flex-1 items-center justify-center bg-surface p-6">
        <div className="w-full max-w-sm">
          <div className="flex items-center gap-2.5 lg:hidden">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary font-mono text-sm font-bold text-on_primary">
              rc
            </div>
            <span className="font-headline text-lg font-bold tracking-tight">rconfig</span>
          </div>

          <h2 className="mt-6 font-display text-2xl font-bold tracking-tight lg:mt-0">Sign in</h2>
          <p className="mt-1.5 text-sm text-secondary">
            Use the Google account your team&apos;s apps are registered under.
          </p>

          {error && (
            <p
              role="alert"
              className="mt-5 rounded-md border border-error/30 bg-error_container px-3 py-2.5 text-sm text-on_error_container"
            >
              {error}
            </p>
          )}

          <button
            onClick={signIn}
            disabled={busy}
            data-testid="sign-in-google"
            className="mt-6 flex w-full items-center justify-center gap-3 rounded-md border border-outline bg-surface px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors hover:bg-surface_variant disabled:opacity-60"
          >
            <GoogleIcon />
            {busy ? "Redirecting to Google…" : "Continue with Google"}
          </button>

          {/* Google is the only provider wired up. Saying so prevents a hunt for an email
              field that does not exist. */}
          <p className="mt-6 text-xs leading-relaxed text-secondary">
            Google is currently the only sign-in method. Your account is created on first sign-in,
            and you will only see apps you own or have been added to.
          </p>

          <p className="mt-4 text-xs text-secondary">
            Free for up to 5 apps, with every feature.{" "}
            <a href="/pricing" className="font-medium text-primary hover:underline">See pricing</a>
            <span className="lg:hidden">
              {" · "}
              <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline">GitHub</a>
            </span>
          </p>
        </div>
      </section>
    </main>
    <SiteFooter />
    </>
  )
}
