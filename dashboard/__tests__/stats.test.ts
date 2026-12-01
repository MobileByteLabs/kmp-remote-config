import { liftInterval, probToBeat, rng, thompsonWeights } from "@/lib/stats"

describe("Bayesian A/B statistics (same known cases as the edge copy)", () => {
  it("equal arms → P(beat) ≈ 0.5", () => {
    expect(Math.abs(probToBeat({ conversions: 100, exposures: 1000 }, { conversions: 100, exposures: 1000 }, rng(7)) - 0.5)).toBeLessThan(0.03)
  })
  it("120/1000 vs 100/1000 → P(beat) ≈ 0.92", () => {
    expect(Math.abs(probToBeat({ conversions: 120, exposures: 1000 }, { conversions: 100, exposures: 1000 }, rng(7)) - 0.92)).toBeLessThan(0.03)
  })
  it("lift interval brackets the observed 20% lift", () => {
    const [lo, hi] = liftInterval({ conversions: 120, exposures: 1000 }, { conversions: 100, exposures: 1000 }, rng(7))
    expect(lo).toBeLessThan(0.2)
    expect(hi).toBeGreaterThan(0.2)
  })
  it("Thompson weights sum to 10000 with a 5% floor", () => {
    const w = thompsonWeights([{ conversions: 50, exposures: 1000 }, { conversions: 100, exposures: 1000 }], rng(3))
    expect(w[0] + w[1]).toBe(10000)
    expect(w[0]).toBeGreaterThanOrEqual(500)
  })
})
