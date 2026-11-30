/**
 * Members, grouped by person, each with their role in every product the viewer can see — and whether
 * the viewer may change it. Mirrors the 044 trigger and the owner-only RLS policy, so the UI never
 * offers a change the database will refuse; the database still decides.
 */
export const ROLES = ["owner", "editor", "viewer"] as const
export type Role = (typeof ROLES)[number]

export type Membership = { app_id: string; user_id: string; role: string }

export type Access = {
  appId: string
  appName: string
  role: string
  /** null when the viewer may change it; otherwise why not. */
  locked: string | null
}

export function memberAccess(
  rows: Membership[],
  me: string,
  apps: { id: string; display_name: string; owner_id: string | null }[],
): Map<string, Access[]> {
  const app = new Map(apps.map((a) => [a.id, a]))
  const myRole = new Map(rows.filter((r) => r.user_id === me).map((r) => [r.app_id, r.role]))
  const owners = new Map<string, number>()
  for (const r of rows) if (r.role === "owner") owners.set(r.app_id, (owners.get(r.app_id) ?? 0) + 1)

  const byUser = new Map<string, Access[]>()
  for (const r of rows) {
    const a = app.get(r.app_id)
    let locked: string | null = null
    if (myRole.get(r.app_id) !== "owner") locked = "Only an owner of this app can change roles"
    else if (a?.owner_id === r.user_id && r.user_id !== me) locked = "Created this app — only they can change their role"
    else if (r.role === "owner" && owners.get(r.app_id) === 1) locked = "The only owner — make someone else an owner first"
    const list = byUser.get(r.user_id) ?? []
    list.push({ appId: r.app_id, appName: a?.display_name ?? r.app_id.slice(0, 8), role: r.role, locked })
    byUser.set(r.user_id, list)
  }
  for (const list of byUser.values()) list.sort((x, y) => x.appName.localeCompare(y.appName))
  return byUser
}
