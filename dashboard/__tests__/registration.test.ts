import { expandPlatforms, parseRegistration } from "@/lib/registration"

const base = { choice: "android" as const, bundleId: "com.example.app", fingerprints: "", teamId: "", origins: "" }

describe("registration", () => {
  it("KMP registers all four platforms", () => {
    expect(expandPlatforms("kmp")).toEqual(["android", "ios", "desktop", "web"])
    expect(expandPlatforms("ios")).toEqual(["ios"])
  })

  it("normalises SHA-1 and SHA-256 fingerprints in any format", () => {
    const r = parseRegistration({ ...base, fingerprints: "aa bb cc dd ee ff 00 11 22 33 44 55 66 77 88 99 aa bb cc dd\n" + "1".repeat(64) })
    expect("ok" in r && r.ok.fingerprints[0]).toBe("AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD")
    expect("ok" in r && r.ok.fingerprints[1].split(":")).toHaveLength(32)
  })

  it("names what is wrong", () => {
    expect(parseRegistration({ ...base, bundleId: "bad id" })).toHaveProperty("error")
    expect("error" in parseRegistration({ ...base, fingerprints: "ABCD" }) && parseRegistration({ ...base, fingerprints: "ABCD" })).toBeTruthy()
    expect(parseRegistration({ ...base, origins: "http://evil.example" })).toHaveProperty("error")
  })

  it("requires a fingerprint for Android, and only for Android", () => {
    expect(parseRegistration(base)).toHaveProperty("error")
    expect(parseRegistration({ ...base, choice: "kmp" })).toHaveProperty("error")
    expect(parseRegistration({ ...base, choice: "ios" })).toHaveProperty("ok")
    expect(parseRegistration({ ...base, fingerprints: "1".repeat(64) })).toHaveProperty("ok")
  })

  it("keeps only the origin of a pasted URL", () => {
    const r = parseRegistration({ ...base, choice: "web", origins: "https://app.example.com/path?x=1 http://localhost:3000" })
    expect("ok" in r && r.ok.origins).toEqual(["https://app.example.com", "http://localhost:3000"])
  })
})
