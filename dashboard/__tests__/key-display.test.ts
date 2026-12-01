import { isServing, keyBadge, remaining } from "@/lib/key-display"

const now = Date.parse("2026-11-28T12:00:00Z")

describe("keyBadge", () => {
  it("marks an active key by kind", () => {
    expect(keyBadge({ environment: "live", revoked_at: null }, now)).toEqual({ label: "live", tone: "live" })
    expect(keyBadge({ environment: "test", revoked_at: null }, now).tone).toBe("test")
  })

  it("revoked beats environment — a revoked live key must not read as live", () => {
    expect(keyBadge({ environment: "live", revoked_at: "2026-10-05T00:00:00Z" }, now)).toEqual({ label: "revoked", tone: "revoked" })
  })

  it("a rotated key reads as rotating out until its grace period ends, then as revoked", () => {
    expect(keyBadge({ environment: "live", revoked_at: null, expires_at: "2026-11-29T12:00:00Z" }, now).label).toBe("rotating out")
    expect(keyBadge({ environment: "live", revoked_at: null, expires_at: "2026-11-28T11:00:00Z" }, now).label).toBe("revoked")
  })
})

describe("isServing / remaining", () => {
  it("serves until revoked or expired", () => {
    expect(isServing({ environment: "live", revoked_at: null }, now)).toBe(true)
    expect(isServing({ environment: "live", revoked_at: null, expires_at: "2026-11-28T11:00:00Z" }, now)).toBe(false)
    expect(isServing({ environment: "live", revoked_at: "2026-11-01T00:00:00Z" }, now)).toBe(false)
  })
  it("says how long a rotating key has left", () => {
    expect(remaining("2026-12-05T12:00:00Z", now)).toBe("in 7 days")
    expect(remaining("2026-11-28T18:00:00Z", now)).toBe("in 6 hours")
  })
})
