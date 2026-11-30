# Server-side config

> Read the same parameters, conditions and experiments in your backend — plus values apps never see.

Apps fetch their values over `/v1-configs`. A backend uses the **server SDK** instead: it loads the published
version once, keeps it fresh in the background, and evaluates every request **locally** — no network call per
request, and the same answer a device with the same audience gets.

It runs on Node 20+, Deno and Bun — and on the JVM / any Kotlin target (see [Kotlin and JVM backends](#kotlin-and-jvm-backends)).

## 1. Create a read token

**Account → Access tokens → New token**, permission **read** (add **events** if the server reports experiment
exposures — see [Experiments](#experiments)), scoped to the product. It is an `rcp_…` token: a secret, for servers
only — never ship it in an app (apps use the publishable `rck_…` key).

## 2. Initialise once

```ts
import { createServerConfig } from "@mobilebytelabs/rconfig-server"

export const rc = createServerConfig({
  appId: "8afa967b-…",
  token: process.env.RCONFIG_TOKEN,     // rcp_ with read on this product
  environment: "prod",                  // dev | staging | prod
  refreshSeconds: 60,                   // background refresh; 0 = never
  defaults: { checkout_copy: "Proceed", llm_temperature: 0.2 },
})
await rc.init()                         // throws if the first load fails — fail the boot, not a request
```

## 3. Evaluate per request

```ts
app.post("/checkout", (req, res) => {
  const config = rc.evaluate({
    platform: "web",
    app_version: req.header("x-app-version"),
    country: req.header("cf-ipcountry"),
    signals: { tier: req.user.plan },   // the same custom signals your apps set
    device: req.user.id,                // stable id: percentage rollouts and experiments bucket on it
  })
  const copy = config.getString("checkout_copy")
  const temperature = config.getNumber("llm_temperature")
  config.getValue("llm_temperature")    // { value: 0.2, source: "remote" | "default" | "static" }
  …
})
```

`evaluate` is synchronous. The audience fields are the ones [conditions](conditions.md) target; leave out what
you do not know and conditions on it simply do not match.

| Getter | Returns |
|---|---|
| `getString` / `getNumber` / `getBoolean` / `getJson` | the published value; your default when the key is not published or has the wrong type; then `""` / `0` / `false` / `undefined` |
| `getValue(key)` | `{ value, source }` — `remote` (published), `default` (yours) or `static` (nothing) |
| `parameters` | every published value for this audience |
| `experimentKeys` | which keys came from which experiment variant |
| `version` | the published version evaluated (`null` before the first publish) |

## Server-only parameters

Tick **Server only** when you create a parameter (or click its *Apps + server* badge). The value is published for
backends and **never sent to apps** — not the value, not its group name. Use it for prompts, thresholds, partner
ids, feature kill switches that only the server enforces.

Server-only parameters take conditions, overrides, experiments and environments like any other. Promote and
export / import keep the flag. Turning it off asks first: after the next publish every device can read the value.

The CLI and MCP take it too: `rconfig params set llm_prompt "You are terse." --server-only`, and
`server_only: true` on `create_parameter` / `update_parameter`.

## Experiments

Running [experiments](experiments.md) apply on the server exactly as on devices — same enrollment, same
variant, same live bandit weights — so a user sees one variant whether a value is read by the app or by your
API, as long as you pass the app's device id as `device`.

When the server **uses** an experiment value, report the exposure; report the goal event when it happens. Both go
in the same results as the apps' — first exposure wins per device, and a goal converts only an exposed device —
so an experiment read by the app, by the server, or by both is measured once.

```ts
const config = rc.evaluate({ platform: "web", device: user.id })
const prompt = config.getString("llm_prompt")
rc.reportExposure(config, user.id)       // one exposure per experiment this evaluation used
…
rc.track(user.id, "purchase", { plan: "pro" })   // the experiment's goal event
```

Events are queued and sent in batches (every `flushSeconds`, default 10, at most 100 per call); a failed send
stays queued. `await rc.flush()` sends now, and `await rc.close()` flushes before shutdown. Reporting needs the
token's **events** permission — it can report events and nothing else, so a read token can never skew results and
a reporting backend never needs write access.

## Updates and outages

- A publish reaches the server on its next refresh (every `refreshSeconds`). `rc.onUpdate(v => …)` fires with
  the new version.
- A failed refresh keeps the last good version: a control-plane outage never changes what a running backend
  serves. The refresh timer never keeps the process alive on its own; `rc.close()` stops it.
- Only **published** values are evaluated. Drafts never reach a server, exactly as they never reach an app.

## Compared with Firebase

Firebase keeps a separate **server template** next to the client one. Here there is one set of parameters, and
**Server only** marks the ones apps must not receive — one place to edit, one publish, one history.

## Kotlin and JVM backends

`cmp-remote-config` carries the same server client for Ktor, Spring or any Kotlin target —
`com.mobilebytelabs.remoteconfig.server.ServerRemoteConfig`. Its evaluator is a line-for-line port held to the same
truth tables as the TypeScript and SQL (conditions, overrides and experiment assignment), so a JVM backend, a Node
backend and a device given one audience get one answer.

```kotlin
val rc = ServerRemoteConfig(
    appId = "8afa967b-…",
    token = System.getenv("RCONFIG_TOKEN"),      // rcp_ with read (+ events to report)
    httpClient = HttpClient(CIO),
    environment = "prod",
    defaults = mapOf("llm_temperature" to 0.2),
)
rc.init()                                        // throws if the first load fails
rc.start(applicationScope)                       // refresh every 60 s, send events every 10 s

val config = rc.evaluate(ServerAudience(platform = "web", device = userId, signals = mapOf("tier" to JsonPrimitive("pro"))))
config.getString("llm_prompt")
config.getValue("llm_temperature").source       // REMOTE · DEFAULT · STATIC
rc.reportExposure(config, userId)
rc.track(userId, "purchase")
```
