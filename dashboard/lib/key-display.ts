export type KeyTone = "live" | "test" | "revoked" | "expiring"

type KeyLike = { environment: string; revoked_at: string | null; expires_at?: string | null }

/**
 * The badge is the only thing separating a serving key from a dead one on screen — keys stay
 * displayable because they are publishable — so it is a tested function, not a className.
 * Revoked (or past its rotation grace period) beats everything.
 */
export function keyBadge(key: KeyLike, now: number = Date.now()): { label: string; tone: KeyTone } {
  if (key.revoked_at) return { label: "revoked", tone: "revoked" }
  if (key.expires_at) {
    return Date.parse(key.expires_at) <= now
      ? { label: "revoked", tone: "revoked" }
      : { label: "rotating out", tone: "expiring" }
  }
  return key.environment === "live" ? { label: "live", tone: "live" } : { label: "test", tone: "test" }
}

/** Serving right now: not revoked, not past its grace period. */
export function isServing(key: KeyLike, now: number = Date.now()): boolean {
  return !key.revoked_at && (!key.expires_at || Date.parse(key.expires_at) > now)
}

/** "in 6 days", "in 3 hours" — how long a rotated key keeps working. */
export function remaining(iso: string, now: number = Date.now()): string {
  const h = Math.max(0, Math.round((Date.parse(iso) - now) / 36e5))
  return h >= 48 ? `in ${Math.round(h / 24)} days` : h >= 1 ? `in ${h} hours` : "within the hour"
}

export const GRACE_OPTIONS = [
  { label: "Immediately", hours: 0 },
  { label: "After 24 hours", hours: 24 },
  { label: "After 7 days", hours: 168 },
  { label: "After 30 days", hours: 720 },
] as const
