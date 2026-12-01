# rconfig

> Remote config, A/B experiments and server-driven UI for any app.

rconfig changes what your app does **without a release**: typed parameters with defaults, conditions that target
a platform, version, country or custom signal, staged rollouts, A/B and bandit experiments, and 14 ready-made in-app
UI templates (announcements, update prompts, paywalls, surveys…). A publish reaches running apps in seconds over
realtime; usage comes back as analytics.

It is one Kotlin Multiplatform SDK with an idiomatic surface for every kind of app:

| You build | Start here |
|---|---|
| Kotlin Multiplatform (Android · iOS · desktop · web) | [KMP quickstart](quickstart-kmp.md) |
| Android only — Kotlin (Hilt · Koin · Dagger · no DI, Compose or Views) or Java | [Android quickstart](quickstart-android.md) |
| iOS only — Swift / SwiftUI | [iOS quickstart](quickstart-ios.md) |
| Desktop only — Compose Desktop, Swing or Java | [Desktop quickstart](quickstart-desktop.md) |
| Web only — TypeScript / JavaScript | [Web quickstart](quickstart-web.md) |
| A backend — Node, Deno or Bun | [Server-side config](server.md) |
| Using an AI agent | [One prompt to integrate](agents.md) |

**One instance, your DI.** Initialise the SDK once — Koin, Hilt, Dagger or by hand — and inject `RemoteConfig`
into ViewModels and composables or reach it as `RemoteConfig.instance`; values are `Flow`s, `suspend` calls and Compose
state. See [Initialise once, use anywhere](dependency-injection.md).

**How it fits together.** You author drafts in the [dashboard](https://rconfig.mobilebytesensei.com), the
[CLI](cli.md), the [admin API](rest-api.md) or an [AI agent via MCP](mcp.md). Nothing reaches devices until
you **publish**; every publish is a numbered version you can roll back. Apps fetch with a publishable key
(`rck_…`) that is bound to your [registered platforms](security.md).
