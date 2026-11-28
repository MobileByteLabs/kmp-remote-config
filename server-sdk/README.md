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
})
await rc.init()                     // throws if the first load fails

const { parameters, version } = rc.evaluate({
  platform: "web", app_version: "2.1.0", country: "GB", locale: "en-GB",
  signals: { tier: "pro" }, device: userId, // device = the stable id percentage rollouts bucket on
})
rc.onUpdate((v) => log(`now serving v${v}`))
```

- **Same answers as devices.** The resolver is held, case by case, to `contract/resolve-vectors.json`,
  the same table the database's `resolve_parameters` is tested against. Proven against the live
  plane: 20 of 20 audiences identical to `/v1-configs`.
- **Outage-safe.** A failed refresh keeps the last good snapshot; the refresh timer never keeps a
  process alive on its own.
- **Published values only.** Drafts never appear until someone publishes.

**JVM backends** use the KMP SDK's `jvm` artifact (the `sample-headless` pattern), which fetches per
audience over `/v1-configs`. Local snapshot evaluation is deliberately not provided on the JVM: it
would be a second evaluator implementation to keep in step.
