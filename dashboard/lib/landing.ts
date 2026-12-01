/** The cookie that remembers the last product opened. It only decides where `/` lands. */
export const LAST_APP_COOKIE = "rc_last_app"

const APP_PATH = /^\/apps\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i

/** The product id in an `/apps/<uuid>…` path, or null. */
export function appIdFromPath(pathname: string): string | null {
  return APP_PATH.exec(pathname)?.[1]?.toLowerCase() ?? null
}

export type Landing = { kind: "app"; id: string } | { kind: "picker" } | { kind: "empty" }

/**
 * Where `/` sends a signed-in operator.
 *
 * `appIds` is what RLS let the caller select, so a cookie naming a product they no longer belong
 * to (or never did) is simply not in the list and is ignored — the cookie is a hint, never a grant.
 */
export function resolveLanding(cookie: string | undefined, appIds: string[]): Landing {
  if (appIds.length === 0) return { kind: "empty" }
  const remembered = cookie?.toLowerCase()
  if (remembered && appIds.includes(remembered)) return { kind: "app", id: remembered }
  if (appIds.length === 1) return { kind: "app", id: appIds[0] }
  return { kind: "picker" }
}
