import { appIdFromPath, resolveLanding } from "@/lib/landing"

const A = "aaaaaaaa-0000-0000-0000-000000000001"
const B = "bbbbbbbb-0000-0000-0000-000000000002"

describe("resolveLanding", () => {
  it("lands on the remembered product when the caller still has it", () => {
    expect(resolveLanding(B, [A, B])).toEqual({ kind: "app", id: B })
  })
  it("ignores a stale or foreign cookie", () => {
    expect(resolveLanding("cccccccc-0000-0000-0000-000000000003", [A, B])).toEqual({ kind: "picker" })
  })
  it("goes straight to the only product", () => {
    expect(resolveLanding(undefined, [A])).toEqual({ kind: "app", id: A })
    expect(resolveLanding("junk", [A])).toEqual({ kind: "app", id: A })
  })
  it("shows the picker for several products and no cookie", () => {
    expect(resolveLanding(undefined, [A, B])).toEqual({ kind: "picker" })
  })
  it("is the empty state with no products, whatever the cookie says", () => {
    expect(resolveLanding(A, [])).toEqual({ kind: "empty" })
  })
})

describe("appIdFromPath", () => {
  it("reads the id from product paths only", () => {
    expect(appIdFromPath(`/apps/${A}`)).toBe(A)
    expect(appIdFromPath(`/apps/${A}/analytics`)).toBe(A)
    expect(appIdFromPath(`/apps/${A.toUpperCase()}/keys`)).toBe(A)
    expect(appIdFromPath("/apps/new")).toBeNull()
    expect(appIdFromPath("/apps")).toBeNull()
    expect(appIdFromPath(`/apps/${A}x`)).toBeNull()
    expect(appIdFromPath("/dashboard")).toBeNull()
  })
})
