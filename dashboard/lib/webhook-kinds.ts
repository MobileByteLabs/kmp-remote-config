/** Where a webhook can post, and what each destination needs from the operator. */
export const WEBHOOK_KINDS = [
  { kind: "generic", label: "Webhook (signed JSON)", needs: "url", placeholder: "https://api.example.com/rconfig-hook",
    help: "We POST the event as JSON with an X-RC-Signature HMAC header — verify it with the secret shown once." },
  { kind: "slack", label: "Slack", needs: "url", placeholder: "https://hooks.slack.com/services/…",
    help: "Slack → Apps → Incoming Webhooks → Add to a channel, then paste the webhook URL." },
  { kind: "discord", label: "Discord", needs: "url", placeholder: "https://discord.com/api/webhooks/…",
    help: "Channel settings → Integrations → Webhooks → New webhook → Copy URL." },
  { kind: "teams", label: "Microsoft Teams", needs: "url", placeholder: "https://…logic.azure.com/workflows/…",
    help: "In the channel: ⋯ → Workflows → “Post to a channel when a webhook request is received”, then copy its URL." },
  { kind: "google_chat", label: "Google Chat", needs: "url", placeholder: "https://chat.googleapis.com/v1/spaces/…",
    help: "Space → Apps & integrations → Webhooks → Add webhook, then copy the URL." },
  { kind: "telegram", label: "Telegram", needs: "token+target", tokenLabel: "Bot token", targetLabel: "Chat id",
    targetPlaceholder: "-1001234567890",
    help: "Create a bot with @BotFather, add it to the group, and use the group's chat id (e.g. from @userinfobot)." },
  { kind: "whatsapp", label: "WhatsApp (Cloud API)", needs: "token+target", tokenLabel: "Access token", targetLabel: "Phone number id : recipient",
    targetPlaceholder: "1234567890:919876543210",
    help: "Meta for Developers → WhatsApp → API setup: your phone number id, a permanent access token, and the recipient in international digits. WhatsApp only delivers free-form text within 24 hours of the recipient messaging your number." },
] as const

export type WebhookKind = (typeof WEBHOOK_KINDS)[number]["kind"]

export function kindLabel(kind: string): string {
  return WEBHOOK_KINDS.find((k) => k.kind === kind)?.label ?? kind
}
