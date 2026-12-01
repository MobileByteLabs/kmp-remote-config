/** Platforms a product can register; "kmp" is a shorthand that registers all four at once. */
export const PLATFORMS = ["android", "ios", "desktop", "web"] as const
export type Platform = (typeof PLATFORMS)[number]
export type PlatformChoice = Platform | "kmp"

export function expandPlatforms(choice: PlatformChoice): Platform[] {
  return choice === "kmp" ? [...PLATFORMS] : [choice]
}

const BUNDLE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,254}$/

export type RegistrationInput = {
  choice: PlatformChoice
  bundleId: string
  fingerprints: string
  teamId: string
  origins: string
}

export type ParsedRegistration = {
  platforms: Platform[]
  bundleId: string
  fingerprints: string[]
  teamId: string | null
  origins: string[]
}

/** Validates the form; mirrors the CHECK + normalise trigger in 041 so errors name the field. */
export function parseRegistration(i: RegistrationInput): { ok: ParsedRegistration } | { error: string } {
  const bundleId = i.bundleId.trim()
  if (!BUNDLE.test(bundleId)) return { error: "Package / bundle id: letters, digits, dots, dashes or underscores (e.g. com.example.app)." }
  const platforms = expandPlatforms(i.choice)

  const fingerprints: string[] = []
  for (const line of i.fingerprints.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean)) {
    const hex = line.replace(/[^0-9a-fA-F]/g, "").toUpperCase()
    if (hex.length !== 40 && hex.length !== 64) return { error: `"${line}" is not a SHA-1 (40 hex) or SHA-256 (64 hex) fingerprint.` }
    fingerprints.push(hex.match(/.{2}/g)!.join(":"))
  }

  // Without a fingerprint an Android registration checks the package name only, which any caller
  // can type. It is the one thing here that ties a request to YOUR build, so it is not optional.
  if (platforms.includes("android") && fingerprints.length === 0) {
    return { error: "Add at least one Android signing-certificate fingerprint (debug, upload or Play app-signing)." }
  }

  const origins: string[] = []
  for (const o of i.origins.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)) {
    try {
      const u = new URL(o)
      if (u.protocol !== "https:" && u.hostname !== "localhost") return { error: `${o}: origins must be https (or localhost).` }
      origins.push(u.origin)
    } catch {
      return { error: `${o} is not a URL like https://app.example.com.` }
    }
  }
  return { ok: { platforms, bundleId, fingerprints, teamId: i.teamId.trim() || null, origins } }
}
