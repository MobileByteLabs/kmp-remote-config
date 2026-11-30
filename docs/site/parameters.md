# Parameters & defaults

> Typed values with in-app defaults and a source.

A parameter is a typed key — `string`, `boolean`, `number` or `json` — with a default. Each value read on the device
has a **source**: `REMOTE` (activated from the server), `DEFAULT` (your in-app default) or `STATIC` (nothing anywhere).

**Fetch vs activate.** `fetch()` downloads; `activate()` applies. `fetchAndActivate()` does both. Activated values
persist across restarts, so a returning user sees the last values before any network call. A wrong type on the server
falls back to your default instead of crashing.

**Server only** parameters are published for backends and never sent to apps — see
[Server-side config](server.md).

**Overrides** give a parameter a different value when a [condition](conditions.md) matches; the lowest priority
number wins.
