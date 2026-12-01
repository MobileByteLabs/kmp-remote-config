# Analytics

> DAU, fetches, impressions, CTR — no extra product.

The SDK batches events (fetch, activate, exposure, custom, kill-switch, UI interactions) and sends them to
`/v1-events`; duplicates are ignored. The dashboard rolls them up hourly per day, platform, app version and country.
Raw events are kept 90 days. No personal data: the device id is a pseudonymous install id.
