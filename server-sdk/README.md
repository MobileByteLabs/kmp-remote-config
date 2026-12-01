# @mobilebytelabs/rconfig-server

Evaluate rconfig parameters inside your backend: Node 20+, Deno or Bun. It makes one API call at
startup and one per refresh; every `evaluate()` after that is local and synchronous.

```ts
import { createServerConfig } from "@mobilebytelabs/rconfig-server"

const rc = createServerConfig({
  appId: "8afa967b-…",
  token: process.env.RCONFIG_TOKEN, // rcp_ access token with `read` on this app — server-side only
  environment: "prod",              // dev | staging | prod
  refreshSeconds: 60,
  defaults: { llm_temperature: 0.2 },
})
await rc.init()                     // throws if the first load fails

const config = rc.evaluate({
  platform: "web", app_version: "2.1.0", country: "GB", locale: "en-GB",
  signals: { tier: "pro" }, device: userId, // device = the stable id rollouts and experiments bucket on
})
config.getNumber("llm_temperature")        // published value, else your default
config.getValue("llm_prompt")              // { value, source: "remote" | "default" | "static" }
rc.onUpdate((v) => log(`now serving v${v}`))

rc.reportExposure(config, userId)          // experiment values used → exposure (token needs `events`)
rc.track(userId, "purchase")               // goal event → conversion
await rc.close()                           // flushes queued events
```

- **Same answers as devices.** Overrides resolve with the resolver held, case by case, to
  `contract/resolve-vectors.json` — the table SQL `resolve_parameters` is tested against — and
  running experiments apply through the very `applyExperiments` `/v1-configs` runs, with the live
  bandit weights.
- **Server-only parameters.** A parameter marked *server only* (migration 048) is in the snapshot
  this SDK evaluates and is never served to apps.
- **Outage-safe.** A failed refresh keeps the last good snapshot; the refresh timer never keeps a
  process alive on its own.
- **Published values only.** Drafts never appear until someone publishes.

Guide: `docs/site/server.md`.

**JVM / Kotlin backends** use `ServerRemoteConfig` in `cmp-remote-config` — the same client, with a
Kotlin evaluator held to the same truth tables (`contract/condition-vectors.json`,
`resolve-vectors.json`, `experiment-vectors.json`) so the two cannot drift.
