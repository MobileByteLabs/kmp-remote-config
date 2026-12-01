import { execSync } from "node:child_process"
import { expect, test } from "@playwright/test"

test("live values render with their source", async ({ page }) => {
  await page.goto("/")
  await expect(page.locator("#status")).toContainText(/last fetch: (SUCCESS|THROTTLED)/, { timeout: 20_000 })
  const row = page.locator('tr[data-key="max_upload_mb"]')
  await expect(row.locator(".source")).toHaveText("REMOTE")
  await expect(page.locator('tr[data-key="checkout_copy"] td').nth(1)).not.toHaveText("Proceed to checkout")
  await page.screenshot({ path: "test-results/values.png", fullPage: true })
})

test("a delivered template renders, is announced, and dismisses", async ({ page }) => {
  await page.goto("/")
  const card = page.locator(".rc-card")
  await expect(card).toBeVisible({ timeout: 20_000 })
  await page.screenshot({ path: "test-results/template.png", fullPage: true })
  const role = await card.getAttribute("role")
  expect(["dialog", "status"]).toContain(role)
  if (role === "dialog") await expect(card).toHaveAttribute("aria-modal", "true")
  await card.getByRole("button", { name: "Not now" }).click()
  await expect(card).toHaveCount(0)
})

test("a publish reaches the page without a reload", async ({ page }) => {
  test.skip(!process.env.RC_PUBLISH_CMD, "RC_PUBLISH_CMD not set")
  await page.goto("/")
  await expect(page.locator("#status")).toContainText("last fetch", { timeout: 20_000 })
  await page.waitForTimeout(3_000) // let the realtime socket join
  const value = execSync(process.env.RC_PUBLISH_CMD!, { encoding: "utf8" }).trim()
  expect(value).toMatch(/web probe/)
  await expect(page.getByTestId("updates")).toContainText("realtime_probe", { timeout: 15_000 })
  await expect(page.locator('tr[data-key="realtime_probe"] td').nth(1)).toHaveText(value)
  await page.screenshot({ path: "test-results/realtime.png", fullPage: true })
})
