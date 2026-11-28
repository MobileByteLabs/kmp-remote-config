import { readFileSync } from "node:fs"
import { join } from "node:path"
import { SETTINGS_BOUNDS, validateSettings } from "@/lib/settings-validate"

const ok = { fetch_interval_seconds: 3600, cache_ttl_seconds: 86400, max_retries: 3, backoff_base_seconds: 2 }

describe("validateSettings", () => {
  it("accepts the defaults and the exact bounds", () => {
    expect(validateSettings(ok)).toEqual({})
    for (const [k, b] of Object.entries(SETTINGS_BOUNDS)) {
      expect(validateSettings({ ...ok, [k]: b.min })).toEqual({})
      expect(validateSettings({ ...ok, [k]: b.max })).toEqual({})
    }
  })

  it("names the field for out-of-bounds, fractional or missing values", () => {
    expect(validateSettings({ ...ok, fetch_interval_seconds: 59 }).fetch_interval_seconds).toMatch(/60 and 86400/)
    expect(validateSettings({ ...ok, max_retries: 11 }).max_retries).toBeDefined()
    expect(validateSettings({ ...ok, backoff_base_seconds: 1.5 }).backoff_base_seconds).toBeDefined()
    expect(validateSettings({ ...ok, cache_ttl_seconds: undefined }).cache_ttl_seconds).toBeDefined()
  })

  it("matches the CHECK constraints in 013_app_settings.sql exactly", () => {
    const sql = readFileSync(join(__dirname, "../../supabase/migrations/013_app_settings.sql"), "utf8")
    for (const [k, b] of Object.entries(SETTINGS_BOUNDS)) {
      expect(sql).toMatch(new RegExp(`CHECK \\(${k} BETWEEN ${b.min} AND ${b.max}\\)`))
    }
  })
})
