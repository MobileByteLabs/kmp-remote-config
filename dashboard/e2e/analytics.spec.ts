import { expect, test } from "@playwright/test"
import { ids } from "./ids"

/** 07 — landing, cross-product analytics, per-product analytics, SDK settings (local stack). */

test("/ lands on the last product opened, and shows the picker without a cookie", async ({ page, context }) => {
  await page.goto(`/apps/${ids.app_a2_id}`)
  await page.goto("/")
  await expect(page).toHaveURL(new RegExp(`/apps/${ids.app_a2_id}$`))

  await context.clearCookies({ name: "rc_last_app" })
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "Choose a product" })).toBeVisible()
  await expect(page.getByTestId("picker-card")).toHaveCount(3)
  await expect(page.getByTestId("picker-add")).toBeVisible()
})

test("the dashboard shows products side by side, switches range, and never zero-fills", async ({ page }) => {
  await page.goto("/dashboard?range=7")
  const a = page.getByTestId("product-usage").filter({ hasText: "E2E App A" })
  await expect(a.getByTestId("kpi-card").first()).toContainText("25")
  await expect(a.getByTestId("platform-mix")).toBeVisible()
  await expect(page.getByTestId("product-usage").filter({ hasText: "E2E Quiet Product" }).getByTestId("no-events")).toBeVisible()

  await page.getByRole("link", { name: "90 days" }).click()
  await expect(page).toHaveURL(/range=90/, { timeout: 40_000 })
  await expect(a.getByTestId("kpi-card").first()).not.toContainText(/^Avg DAU25/)
})

test("per-product analytics filters by platform via the URL", async ({ page }) => {
  await page.goto(`/apps/${ids.app_a_id}/analytics?range=30`)
  await expect(page.getByTestId("analytics-charts")).toBeVisible()
  await page.goto(`/apps/${ids.app_a_id}/analytics?range=30&platform=ios`)
  await expect(page.getByText("Avg DAU (approx.)")).toBeVisible()
  await expect(page.getByTestId("platform-mix")).toContainText("ios 100%")
})

test("the overview chart shows rolled-up impressions", async ({ page }) => {
  await page.goto(`/apps/${ids.app_a_id}`)
  await expect(page.getByText("Impressions — last 14 days")).toBeVisible({ timeout: 40_000 })
  await expect(page.getByText("No impressions recorded yet.")).toHaveCount(0)
  await expect(page.locator(".recharts-bar-rectangle").first()).toBeVisible({ timeout: 20_000 })
})

test("settings persist, and a viewer cannot submit", async ({ page, browser }) => {
  await page.goto(`/apps/${ids.app_a_id}/settings`)
  const field = page.locator('input[name="fetch_interval_seconds"]')
  // Pick a value other than the stored one, so the test holds on a re-run against the same stack.
  const [preset, seconds] = (await field.inputValue()) === "900" ? ["1 h", "3600"] : ["15 min", "900"]
  await page.getByRole("button", { name: preset }).click()
  await page.getByRole("button", { name: "Save settings" }).click()
  await expect(page.getByRole("status")).toContainText("Saved")
  await page.reload()
  await expect(field).toHaveValue(seconds)

  const ctx = await browser.newContext({ storageState: "e2e/fixtures/user-b.json" })
  const viewer = await ctx.newPage()
  await viewer.goto(`/apps/${ids.app_shared_id}/settings`)
  await expect(viewer.getByTestId("read-only")).toBeVisible()
  await expect(viewer.locator('input[name="fetch_interval_seconds"]')).toBeDisabled()
  await ctx.close()
})
