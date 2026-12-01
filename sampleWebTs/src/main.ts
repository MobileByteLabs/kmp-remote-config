import { RConfig, renderTemplates } from "@mobilebytelabs/rconfig"

// A publishable key is not a secret: the server binds it to this package name.
const rc = new RConfig("rck_test_6ru6HtYkl9xYJLvdAawTxiyJGyUgoj1E", "com.mobilebytesensei.rconfig", "1.0.0", {
  platform: "web",
  defaults: { welcome_banner_enabled: false, max_upload_mb: 50, checkout_copy: "Proceed to checkout" },
  signals: { tier: "pro" },
})

const $ = (id: string) => document.getElementById(id)!

function renderValues(): void {
  $("values").replaceChildren(
    ...rc.keys().map((key) => {
      const row = document.createElement("tr")
      row.dataset.key = key
      row.innerHTML = `<td>${key}</td><td></td><td class="source"></td>`
      row.children[1].textContent = rc.getString(key)
      row.children[2].textContent = rc.getSource(key)
      return row
    }),
  )
}

renderValues()
const changed = await rc.fetchAndActivate()
$("status").textContent = `last fetch: ${rc.lastFetchStatus()}${changed ? " · activated" : ""}`
renderValues()

// Publish in the dashboard → the changed keys arrive here without a reload. As with Firebase, the
// update is fetched but not applied: activate() when it is safe for this screen to change.
rc.onConfigUpdate((keys) => {
  rc.activate()
  $("updates").textContent = `real-time: updated ${keys.join(", ")} at ${new Date().toLocaleTimeString()}`
  renderValues()
})

await renderTemplates($("templates"), rc)

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void rc.flushEvents()
})
