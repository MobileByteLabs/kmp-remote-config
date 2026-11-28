/** The invitation email: one per invitee, listing every product they were invited to. */
export type InviteLine = { app: string; role: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!))

export function buildInviteEmail(to: string, inviter: string, lines: InviteLine[], dashboardUrl: string) {
  const products = lines.length === 1 ? `“${lines[0].app}”` : `${lines.length} products`
  const subject = `${inviter} invited you to ${products} on rconfig`
  const link = `${dashboardUrl.replace(/\/$/, "")}/invitations`
  const list = lines.map((l) => `• ${l.app} — ${l.role}`).join("\n")
  const text = `${inviter} invited you to manage remote config on rconfig:\n\n${list}\n\n` +
    `Sign in with ${to} to accept or decline: ${link}\n\nThe invitation expires in 14 days. If you weren't expecting it, ignore this email.`
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:520px;margin:0 auto;color:#1d1b20">
<p style="font-size:18px;font-weight:700;margin:0 0 12px">You're invited to rconfig</p>
<p style="margin:0 0 12px"><strong>${esc(inviter)}</strong> invited you to manage remote config for:</p>
<ul style="margin:0 0 16px;padding-left:20px">${lines.map((l) => `<li><strong>${esc(l.app)}</strong> — ${esc(l.role)}</li>`).join("")}</ul>
<p style="margin:0 0 20px"><a href="${esc(link)}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:10px 18px;border-radius:999px;font-weight:600">Review invitation</a></p>
<p style="font-size:13px;color:#555;margin:0">Sign in with <strong>${esc(to)}</strong> to accept or decline. The invitation expires in 14 days. If you weren't expecting it, you can ignore this email.</p>
</div>`
  return { to, subject, text, html }
}
