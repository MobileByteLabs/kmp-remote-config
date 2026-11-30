# Web only (TypeScript / JavaScript)

> An ES module with typings and a plain-DOM template renderer.

```ts
import { RConfig, renderTemplates } from "@mobilebytelabs/rconfig"

const rc = new RConfig("rck_test_…", "com.example.web", "1.0.0", { defaults: { checkout_copy: "Proceed to checkout" } })
await rc.fetchAndActivate()
rc.getString("checkout_copy")                 // getBoolean, getNumber, getSource, keys
rc.onConfigUpdate(() => { rc.activate(); render() })
await renderTemplates(document.getElementById("banner")!, rc)   // all 14 templates, accessible overlays
document.addEventListener("visibilitychange", () => document.hidden && rc.flushEvents())
```

Restrict the key to your site by adding its origin under **Platforms → Web** — browsers enforce it.
