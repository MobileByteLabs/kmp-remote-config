import { readFileSync } from "node:fs"
import { join } from "node:path"
import { PLANS, planLimitMessage } from "@/lib/plan"

// The pricing page must promise exactly what the database enforces (053 plan_app_limit).
const sql = readFileSync(join(__dirname, "..", "..", "supabase", "migrations", "053_plan_limits.sql"), "utf8")

test("each plan's app limit matches plan_app_limit in migration 053", () => {
  const free = /WHEN 'free' THEN (\d+)/.exec(sql)?.[1]
  const pro = /WHEN 'pro' THEN (\d+)/.exec(sql)?.[1]
  expect(PLANS.find((p) => p.id === "free")?.appLimit).toBe(Number(free))
  expect(PLANS.find((p) => p.id === "pro")?.appLimit).toBe(Number(pro))
  // team and enterprise fall to `ELSE NULL` — unlimited.
  expect(sql).toMatch(/WHEN 'pro' THEN \d+ ELSE NULL END/)
  expect(PLANS.find((p) => p.id === "team")?.appLimit).toBeNull()
  expect(PLANS.find((p) => p.id === "enterprise")?.appLimit).toBeNull()
})

test("a plan-limit refusal becomes an upgrade message; anything else does not", () => {
  const msg = planLimitMessage({
    code: "23514",
    message: "plan limit: your plan includes 5 app(s) and you own 5. Upgrade at https://rconfig.mobilebytesensei.com/pricing",
  })
  expect(msg).toContain("includes 5 apps")
  expect(msg).toContain("Pricing")
  expect(planLimitMessage({ code: "23514", message: "new row violates check constraint" })).toBeNull()
  expect(planLimitMessage({ code: "23505", message: "plan limit: x" })).toBeNull()
  expect(planLimitMessage(null)).toBeNull()
})

test("every paid plan offers a way to upgrade, and only Free sends people to sign in", () => {
  for (const p of PLANS) expect(p.cta.href).toBeTruthy()
  expect(PLANS.filter((p) => p.cta.href === "/auth/login").map((p) => p.id)).toEqual(["free"])
})
