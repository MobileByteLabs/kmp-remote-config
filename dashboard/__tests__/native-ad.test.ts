import { readFileSync } from "node:fs"
import { join } from "node:path"
import { NATIVE_AD_SIZES, NATIVE_AD_SIZE_LABELS, nativeAdSize } from "@/lib/native-ad"

const ROOT = join(__dirname, "../..")

describe("native ad sizes", () => {
  it("match the server schema (047) format by format", () => {
    const sql = readFileSync(join(ROOT, "supabase/migrations/047_native_ad_sizes.sql"), "utf8")
    const rules = [...sql.matchAll(/"format":\{"const":"(\w+)"\}\}\},"then":\{"properties":\{"size":\{"enum":\[([^\]]+)\]/g)]
    const fromSql = Object.fromEntries(rules.map((m) => [m[1], JSON.parse(`[${m[2]}]`)]))
    expect(fromSql).toEqual(NATIVE_AD_SIZES)
  })

  it("match the SDK's NativeAdFormat (order included — the first is the default)", () => {
    const kt = readFileSync(join(ROOT, "cmp-remote-config/src/commonMain/kotlin/com/mobilebytelabs/remoteconfig/NativeAds.kt"), "utf8")
    const enumValue = Object.fromEntries([...kt.matchAll(/^\s+([A-Z_]+)\("([a-z_]+)"\),?$/gm)].map((m) => [m[1], m[2]]))
    const fromKt = Object.fromEntries([...kt.matchAll(/([A-Z]+)\(\s*"(\w+)",\s*listOf\(([^)]*)\),?\s*\)/g)].map((m) =>
      [m[2], m[3].split(",").map((s) => s.trim()).filter(Boolean).map((s) => enumValue[s.replace("NativeAdSize.", "")])]))
    expect(fromKt).toEqual(NATIVE_AD_SIZES)
  })

  it("labels every size and falls back to the format's first", () => {
    for (const s of Object.values(NATIVE_AD_SIZES).flat()) expect(NATIVE_AD_SIZE_LABELS[s]).toBeTruthy()
    expect(nativeAdSize("card", "medium")).toBe("medium")
    expect(nativeAdSize("banner", "square")).toBe("standard")
    expect(nativeAdSize("media", undefined)).toBe("landscape")
  })
})
