import { requireUser } from "@/lib/require-user"
import { Code, Empty, Hero, Panel, StatCards, Th } from "@/components/Surface"
import { NewWebhookForm, WebhookRowActions } from "@/components/WebhookControls"
import { kindLabel } from "@/lib/webhook-kinds"

type Delivery = {
  id: string
  event: string
  attempt: number
  status: "pending" | "sending" | "sent" | "dead"
  response_status: number | null
  next_attempt_at: string
  created_at: string
}
type Hook = { id: string; url: string; kind: string; label: string | null; target: string | null; events: string[]; active: boolean; created_at: string; webhook_delivery: Delivery[] }

const DOT: Record<Delivery["status"], string> = {
  sent: "bg-tertiary", pending: "bg-warning", sending: "bg-primary", dead: "bg-error",
}

const NODE = `import { createHmac, timingSafeEqual } from "node:crypto"

// raw = the exact request body bytes; header = req.headers["x-rc-signature"]
export function verify(raw, header, secret) {
  const { t, v1 } = Object.fromEntries(header.split(",").map((p) => p.split("=")))
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false // replay window
  const expected = createHmac("sha256", secret).update(\`\${t}.\${raw}\`).digest("hex")
  return timingSafeEqual(Buffer.from(expected), Buffer.from(v1))
}`

const KOTLIN = `fun verify(raw: String, header: String, secret: String): Boolean {
    val parts = header.split(",").associate { it.substringBefore("=") to it.substringAfter("=") }
    val t = parts["t"]?.toLongOrNull() ?: return false
    if (kotlin.math.abs(System.currentTimeMillis() / 1000 - t) > 300) return false
    val mac = javax.crypto.Mac.getInstance("HmacSHA256")
    mac.init(javax.crypto.spec.SecretKeySpec(secret.toByteArray(), "HmacSHA256"))
    val expected = mac.doFinal("$t.$raw".toByteArray()).joinToString("") { "%02x".format(it) }
    return java.security.MessageDigest.isEqual(expected.toByteArray(), parts["v1"].orEmpty().toByteArray())
}`

/**
 * Signed HTTPS callbacks on publish and rollback (migration 033). The payload names what changed —
 * version, changed parameter keys, actor — and never carries a value.
 */
export default async function WebhooksPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { supabase } = await requireUser()
  const { data } = await supabase
    .from("webhook")
    .select("id, url, kind, label, target, events, active, created_at, webhook_delivery(id, event, attempt, status, response_status, next_attempt_at, created_at)")
    .eq("app_id", params.id)
    .order("created_at", { ascending: false })
    .order("created_at", { referencedTable: "webhook_delivery", ascending: false })
    .limit(10, { referencedTable: "webhook_delivery" })
  const hooks = (data ?? []) as Hook[]
  const deliveries = hooks.flatMap((h) => h.webhook_delivery)

  return (
    <div className="p-6">
      <Hero
        eyebrow="Ship · Webhooks"
        title={`${hooks.length} webhook${hooks.length === 1 ? "" : "s"}`}
        subtitle="Call your backend when this app publishes or rolls back. Every request is HMAC-signed; failures retry with backoff for about an hour."
      />
      <StatCards stats={[
        { label: "Webhooks", value: String(hooks.length) },
        { label: "Delivered", value: String(deliveries.filter((d) => d.status === "sent").length), hint: "recent" },
        { label: "Retrying", value: String(deliveries.filter((d) => d.status === "pending" && d.attempt > 0).length) },
        { label: "Failed for good", value: String(deliveries.filter((d) => d.status === "dead").length) },
      ]} />

      <Panel title="Endpoints" action={<NewWebhookForm appId={params.id} />}>
        {hooks.length === 0 ? (
          <Empty>No webhooks yet. Add an HTTPS endpoint to hear about every publish and rollback.</Empty>
        ) : (
          <div className="divide-y divide-outline_variant">
            {hooks.map((h) => (
              <section key={h.id} data-testid="webhook-row" className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">{kindLabel(h.kind)}{h.label ? ` · ${h.label}` : ""}</p>
                    <p className="break-all font-mono text-xs text-on_surface_variant">
                      {h.kind === "telegram" ? `chat ${h.target}` : h.kind === "whatsapp" ? `to +${(h.target ?? "").split(":")[1] ?? ""}` : h.url}
                    </p>
                    <p className="mt-1 text-xs text-secondary">{h.events.join(" · ")} · added {new Date(h.created_at).toLocaleDateString()}</p>
                  </div>
                  <WebhookRowActions webhookId={h.id} kind={h.kind} />
                </div>
                {h.webhook_delivery.length > 0 && (
                  <table className="mt-3 w-full text-xs" data-testid="webhook-deliveries">
                    <thead><tr><Th>Delivery</Th><Th>Event</Th><Th>Status</Th><Th>Attempts</Th><Th>Response</Th></tr></thead>
                    <tbody className="divide-y divide-outline_variant">
                      {h.webhook_delivery.map((d) => (
                        <tr key={d.id}>
                          <td className="px-5 py-2 text-on_surface_variant">{new Date(d.created_at).toLocaleString()}</td>
                          <td className="px-5 py-2 font-mono">{d.event}</td>
                          <td className="px-5 py-2">
                            <span className="inline-flex items-center gap-1.5">
                              <span className={`h-2 w-2 rounded-full ${DOT[d.status]}`} aria-hidden />
                              {d.status}
                              {d.status === "pending" && d.attempt > 0 && (
                                <span className="text-secondary">· next {new Date(d.next_attempt_at).toLocaleTimeString()}</span>
                              )}
                            </span>
                          </td>
                          <td className="px-5 py-2">{d.attempt}</td>
                          <td className="px-5 py-2 font-mono">{d.response_status ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            ))}
          </div>
        )}
      </Panel>

      <Panel title="Verify the signature">
        <div className="space-y-3 p-5 text-sm">
          <p>
            Each request carries <Code>X-RC-Signature: t=&lt;unix seconds&gt;,v1=&lt;hex&gt;</Code>, where{" "}
            <Code>v1 = HMAC-SHA256(secret, &quot;&lt;t&gt;.&lt;raw body&gt;&quot;)</Code>, plus <Code>X-RC-Event</Code> and{" "}
            <Code>X-RC-Delivery</Code>. Verify against the raw body bytes and reject timestamps older than five minutes.
          </p>
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary">Node</p>
          <pre className="overflow-x-auto rounded-md bg-code_background p-3 font-mono text-xs text-code_on_background">{NODE}</pre>
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary">Kotlin / JVM</p>
          <pre className="overflow-x-auto rounded-md bg-code_background p-3 font-mono text-xs text-code_on_background">{KOTLIN}</pre>
        </div>
      </Panel>
    </div>
  )
}
