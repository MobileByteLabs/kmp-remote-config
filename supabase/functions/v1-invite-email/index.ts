import { createClient } from "jsr:@supabase/supabase-js@2";
import { buildInviteEmail, type InviteLine } from "./email.ts";

/**
 * Emails the people the CALLER just invited (rconfig-firebase-parity / 12 T6). The dashboard calls
 * it with the operator's session; only invitations that caller created and that are still open are
 * mailed, one message per invitee listing every product. Sends through Resend from the verified
 * send.mobilebytesensei.com domain. Without RESEND_API_KEY it reports `sent: 0` instead of failing —
 * the invitation itself is already saved and shows up when the invitee signs in.
 */
Deno.serve(async (req) => {
  if (req.method !== "POST") return Response.json({ error: "method" }, { status: 405 });
  const url = Deno.env.get("SUPABASE_URL")!;
  const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const resend = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("RC_INVITE_FROM") ?? "rconfig <noreply@send.mobilebytesensei.com>";
  const dashboard = Deno.env.get("RC_DASHBOARD_URL") ?? "https://rconfig.mobilebytesensei.com";

  const db = createClient(url, svc, { auth: { persistSession: false } });
  const jwt = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const { data: who } = await db.auth.getUser(jwt);
  if (!who?.user) return Response.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const ids: string[] = Array.isArray(body.invitation_ids) ? body.invitation_ids.slice(0, 50) : [];
  if (ids.length === 0) return Response.json({ sent: 0 });

  const { data: rows } = await db.from("app_invitation")
    .select("id, email, role, app:app_id(display_name)")
    .in("id", ids).eq("invited_by", who.user.id)
    .is("accepted_at", null).is("revoked_at", null).is("declined_at", null)
  const byEmail = new Map<string, InviteLine[]>()
  for (const r of rows ?? []) {
    // deno-lint-ignore no-explicit-any
    const app = (r as any).app?.display_name ?? "a product"
    byEmail.set(r.email, [...(byEmail.get(r.email) ?? []), { app, role: r.role }])
  }
  if (!resend) return Response.json({ sent: 0, reason: "email_not_configured" })

  let sent = 0
  const failures: string[] = []
  for (const [to, lines] of byEmail) {
    const m = buildInviteEmail(to, who.user.email ?? "A teammate", lines, dashboard)
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resend}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
    })
    if (res.ok) sent++
    else failures.push(`${to}: ${res.status}`)
  }
  return Response.json({ sent, failures })
});
