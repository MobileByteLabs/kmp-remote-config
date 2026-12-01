import { defineConfig } from "@playwright/test"

// Runs against the LIVE plane (the sample's test key). Set RC_PUBLISH_CMD to a command that
// publishes a new realtime_probe value and prints it, to also prove updates arrive without a reload.
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:5180", screenshot: "on", trace: "retain-on-failure" },
  webServer: { command: "npm run build && npx serve -l 5180 .", url: "http://localhost:5180", reuseExistingServer: true, timeout: 60_000 },
})
