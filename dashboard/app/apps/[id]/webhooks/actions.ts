"use server"

import { requireUser } from "@/lib/require-user"
import { currentEnvironment } from "@/lib/current-environment"
import { WEBHOOK_KINDS, type WebhookKind } from "@/lib/webhook-kinds"

// No revalidatePath (see __tests__/no-revalidate-path.test.ts): callers router.refresh().

export type WebhookEvent = "publish" | "rollback"

/**
 * Creates a webhook of any kind. A `generic` one returns its signing secret — the only time it is
 * readable. Chat destinations return none; their bot/access token goes straight to Vault.
 */
export async function createWebhook(appId: string, input: {
  kind: WebhookKind; url?: string; token?: string; target?: string; label?: string; events: WebhookEvent[]
}) {
  const { supabase } = await requireUser()
  const kind = WEBHOOK_KINDS.find((k) => k.kind === input.kind)
  if (!kind) return { error: "Pick a destination." }
  if (input.events.length === 0) return { error: "Pick at least one event." }
  if (kind.needs === "url" && !/^https:\/\/\S+$/.test((input.url ?? "").trim())) return { error: "The URL must start with https://." }
  if (kind.needs === "token+target" && (!input.token?.trim() || !input.target?.trim())) {
    return { error: `${kind.label} needs both fields.` }
  }
  const { data, error } = await supabase.rpc("webhook_create_channel", {
    p_app: appId, p_kind: input.kind, p_url: input.url?.trim() ?? null, p_events: input.events,
    p_token: input.token?.trim() || null, p_target: input.target?.trim() || null, p_label: input.label?.trim() || null,
    p_environment: await currentEnvironment(),
  })
  if (error) return { error: error.message }
  const row = (Array.isArray(data) ? data[0] : data) as { id: string; secret: string | null } | null
  if (!row?.id) return { error: "The webhook was not created." }
  return { id: row.id, secret: row.secret }
}

export async function rotateWebhookSecret(webhookId: string) {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc("webhook_rotate_secret", { p_webhook: webhookId })
  if (error) return { error: error.message }
  return { secret: data as string }
}

export async function sendTestWebhook(webhookId: string) {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc("webhook_send_test", { p_webhook: webhookId })
  if (error) return { error: error.message }
  return { ok: true }
}

export async function deleteWebhook(webhookId: string) {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc("webhook_delete", { p_webhook: webhookId })
  if (error) return { error: error.message }
  return { ok: true }
}
