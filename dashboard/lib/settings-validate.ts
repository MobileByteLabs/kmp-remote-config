/**
 * SDK settings bounds — a mirror of the CHECK constraints in 013_app_settings.sql.
 *
 * The database is the authority (an API caller bypasses this form); this exists so the form can
 * name the field and the allowed range instead of surfacing a raw constraint error.
 */
export const SETTINGS_BOUNDS = {
  fetch_interval_seconds: { min: 60, max: 86400, label: "Fetch interval" },
  cache_ttl_seconds: { min: 60, max: 604800, label: "Cache TTL" },
  max_retries: { min: 0, max: 10, label: "Max retries" },
  backoff_base_seconds: { min: 1, max: 300, label: "Backoff base" },
} as const

export type NumericSetting = keyof typeof SETTINGS_BOUNDS
export type SettingsInput = Record<NumericSetting, number> & { enabled: boolean; realtime_enabled: boolean }

export const INTERVAL_PRESETS = [
  { label: "1 min", seconds: 60 },
  { label: "15 min", seconds: 900 },
  { label: "1 h", seconds: 3600 },
  { label: "12 h", seconds: 43200 },
] as const

/** Field → message for every out-of-bounds or non-integer value; empty when valid. */
export function validateSettings(s: Partial<Record<NumericSetting, unknown>>): Partial<Record<NumericSetting, string>> {
  const errors: Partial<Record<NumericSetting, string>> = {}
  for (const [key, b] of Object.entries(SETTINGS_BOUNDS) as [NumericSetting, (typeof SETTINGS_BOUNDS)[NumericSetting]][]) {
    const v = s[key]
    if (typeof v !== "number" || !Number.isInteger(v) || v < b.min || v > b.max) {
      errors[key] = `${b.label} must be a whole number between ${b.min} and ${b.max}.`
    }
  }
  return errors
}
