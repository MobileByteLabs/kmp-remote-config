"use client"

import { useRouter } from "next/navigation"
import { ENV_COOKIE, ENVIRONMENTS, type Environment } from "@/lib/environment"

const STYLE: Record<Environment, string> = {
  dev: "bg-secondary_container text-on_secondary_container",
  staging: "bg-warning_container text-on_warning_container",
  // Prod is the one that reaches users, so it is the one that looks like it.
  prod: "bg-error_container text-on_error_container",
}

/**
 * dev / staging / prod for the current product. Every draft, publish and version on the product's
 * pages follows this choice; a device follows its KEY's environment, never this switch.
 */
export function EnvironmentSwitcher({ current }: { current: Environment }) {
  const router = useRouter()
  return (
    <div role="radiogroup" aria-label="Environment" data-testid="environment-switcher"
      className="inline-flex overflow-hidden rounded-full border border-outline_variant text-xs font-semibold">
      {ENVIRONMENTS.map((env) => (
        <button key={env} role="radio" aria-checked={env === current} data-testid={`env-${env}`}
          onClick={() => {
            document.cookie = `${ENV_COOKIE}=${env}; path=/; max-age=31536000; samesite=lax; secure`
            router.refresh()
          }}
          className={`px-3 py-1 uppercase tracking-wide ${env === current ? STYLE[env] : "text-secondary hover:bg-surface_variant"}`}>
          {env}
        </button>
      ))}
    </div>
  )
}
