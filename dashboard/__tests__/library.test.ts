import { CATEGORIES, LIBRARY, RECIPES } from "@/lib/library"
import { TEMPLATE_SAMPLES } from "@/lib/template-spec"

describe("scenario library", () => {
  it("is a real library: every category stocked, ids unique", () => {
    expect(LIBRARY.length).toBeGreaterThanOrEqual(40)
    for (const c of CATEGORIES) expect(LIBRARY.filter((p) => p.category === c).length).toBeGreaterThanOrEqual(3)
    expect(new Set(LIBRARY.map((p) => p.id)).size).toBe(LIBRARY.length)
    expect(new Set(RECIPES.map((r) => r.id)).size).toBe(RECIPES.length)
  })

  it("only uses rendering builtins and displays they allow", () => {
    for (const p of LIBRARY) {
      expect(Object.keys(TEMPLATE_SAMPLES)).toContain(p.template)
      // inline exists only as a native ad's slot (045); every other template is an overlay.
      if (p.template === "native_ad") expect(p.display).toBe("inline")
      else expect(["dialog", "bottom_sheet", "banner", "fullscreen"]).toContain(p.display)
    }
  })

  it("experiment recipes are snake_case parameters with distinct arms", () => {
    for (const r of RECIPES) {
      expect(r.parameter).toMatch(/^[a-z][a-z0-9_]*$/)
      expect(r.control).not.toBe(r.treatment)
    }
  })
})
