/**
 * Native ad sizes per format — the dashboard's copy of NativeAdFormat.sizes (cmp-remote-config
 * NativeAds.kt) and of the allOf rules in supabase/migrations/047_native_ad_sizes.sql. The first size
 * of each format is its default. __tests__/native-ad.test.ts keeps all three equal.
 */
export const NATIVE_AD_SIZES: Record<string, string[]> = {
  banner: ["standard", "large", "full_width", "leaderboard"],
  compact: ["medium", "small", "large"],
  card: ["large", "small", "medium"],
  media: ["landscape", "square", "wide", "portrait"],
}

export const NATIVE_AD_SIZE_LABELS: Record<string, string> = {
  standard: "Standard — one line (320×50)",
  large: "Large",
  full_width: "Full width — edge to edge",
  leaderboard: "Leaderboard — 728×90, tablets",
  small: "Small",
  medium: "Medium",
  square: "Square — 1:1",
  landscape: "Landscape — 4:3",
  wide: "Wide — 16:9",
  portrait: "Portrait — 4:5",
}

/** The size an ad is drawn at: its own when its format allows it, else the format's default. */
export function nativeAdSize(format: string | undefined, size: unknown): string {
  const sizes = NATIVE_AD_SIZES[format ?? ""] ?? NATIVE_AD_SIZES.card
  return typeof size === "string" && sizes.includes(size) ? size : sizes[0]
}
