# Webhooks

> Tell Slack, Teams, Telegram, WhatsApp or your server about publishes.

On publish or rollback rconfig posts to each webhook of the environment. Destinations: a signed JSON webhook
(`X-RC-Signature: t=<ts>,v1=<hmac-sha256(secret, "<ts>.<body>")>`), Slack, Discord, Microsoft Teams, Google Chat,
Telegram (bot token + chat id) and WhatsApp Cloud API (access token + phone number id + recipient). Chat messages say
what was published and which keys changed — never values. Failed deliveries retry with backoff, then dead-letter.
