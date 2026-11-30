# Security model

> Keys, registration, tokens and what each protects.

- **Publishable key (`rck_…`)** — public, ships in your app, one per environment, rotatable with a grace period.
- **Platform registration** — each (platform, package) belongs to one product across all accounts. Requests from an
  unregistered package, an unlisted Android signing certificate or a web page on an unlisted origin are refused.
  Package and fingerprint are request headers, so this stops reuse of your key by another app, not a determined
  attacker who copies them; browser origins are enforced by the browser. Binary proof needs attestation
  (Play Integrity / App Attest).
- **Access token (`rcp_…`)** — secret, for the CLI, MCP, admin API and [server SDKs](server.md); scoped to products
  and to permissions: **read**, **write** (drafts), **publish**, and **events** (a backend reporting experiment
  exposures and goals — nothing else).
- **Roles** — owner, editor (author and publish), viewer (read only), per product.
- **Kill switch** — SDK settings → off makes every device serve in-app defaults on its next fetch.

## Members and roles

Access is per app: **owner** (everything, including members and keys), **editor** (author and publish),
**viewer** (read only). Owners change anyone's role under **Admin → Members**. Two rules are enforced by the
database, whichever way the change is made (dashboard, API, a direct query):

- every app always keeps at least one owner — promote someone else before stepping down;
- only the person who created an app can change their own role in it, so a co-owner cannot take it over.
