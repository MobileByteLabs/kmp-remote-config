import { memberAccess } from "@/lib/members"

const ME = "me", CO = "co", ED = "ed"
const apps = [
  { id: "a1", display_name: "Alpha", owner_id: ME },
  { id: "a2", display_name: "Beta", owner_id: CO },
]

describe("memberAccess", () => {
  it("lets an owner change others, but not the creator of an app they did not create", () => {
    const m = memberAccess([
      { app_id: "a1", user_id: ME, role: "owner" },
      { app_id: "a1", user_id: ED, role: "editor" },
      { app_id: "a2", user_id: CO, role: "owner" },
      { app_id: "a2", user_id: ME, role: "owner" },
    ], ME, apps)
    expect(m.get(ED)![0].locked).toBeNull()
    expect(m.get(CO)![0].locked).toMatch(/Created this app/)
    expect(m.get(ME)!.find((a) => a.appId === "a2")!.locked).toBeNull()      // two owners: may step down
  })

  it("locks the only owner and everything in apps where the viewer is not an owner", () => {
    const m = memberAccess([
      { app_id: "a1", user_id: ME, role: "owner" },
      { app_id: "a2", user_id: CO, role: "owner" },
      { app_id: "a2", user_id: ME, role: "editor" },
      { app_id: "a2", user_id: ED, role: "viewer" },
    ], ME, apps)
    expect(m.get(ME)!.find((a) => a.appId === "a1")!.locked).toMatch(/only owner/)
    expect(m.get(ED)![0].locked).toMatch(/Only an owner/)
    expect(m.get(ME)!.map((a) => a.appName)).toEqual(["Alpha", "Beta"])
  })
})
