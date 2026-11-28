---
name: rconfig-integrate
description: Integrate rconfig (remote config, A/B experiments, server-driven UI) into the current project end to end. Use when the user asks to add rconfig / remote config, or pastes an rcp_ access token or rck_ publishable key with "integrate".
---

# Integrate rconfig

Requires the `rconfig` MCP server (`claude mcp add rconfig -e RCONFIG_ACCESS_TOKEN=rcp_… -- npx -y @mobilebytelabs/rconfig-mcp`).
If the user pasted a token or key in chat, use it for this task only. An rck_ publishable key is public and goes in
the setup file; an rcp_ access token is secret — never write it to any file.

1. `detect_project` with the project root. Tell the user what was found (type, package id). If nothing is
   detected, ask which module is the app.
2. `integrate_project` with `dry_run: true` (pass `key` if the user gave an rck_ key). Show the patch.
3. `integrate_project` for real. With a token this also creates the product, its key and a published
   `welcome_message` parameter.
4. Do the listed next steps in code: call the setup's `start` at app startup, render the template host at the
   UI root, and display `welcomeMessage()` somewhere visible (KMP: `RConfigSetup.start(httpClient, version)` +
   `RConfigTemplates()`; Android/desktop: `RConfigSetup.start()`; iOS: `RConfigSetup.start()` +
   `RConfigTemplateView()`; web: `await startRConfig()`).
5. Build the project with its normal command and fix anything you broke.
6. `verify_integration` with the key, package and platform. Success = `ok: true` and `welcome_message` in
   `parameters`. On `app_not_registered` / `cert_mismatch`, tell the user to register the package (and Android
   signing fingerprints) under Platforms in the dashboard.
7. Report: what changed, the dashboard link https://rconfig.mobilebytesensei.com, and that edits go live only
   after Publish.
