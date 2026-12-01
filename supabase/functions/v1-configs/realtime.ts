/**
 * The realtime channel a device may listen on (rconfig-firebase-parity / 04). A publish broadcasts
 * `{version, changed_keys}` on `rc:<app topic>:<environment>` (migration 036); the device refetches
 * through /v1-configs on a message, so the socket carries no values and needs no app credential —
 * only the project's public anon key. Omitted under the kill switch or when realtime is off, which
 * is how a device learns to close its socket.
 */
export interface RealtimeBlock {
  url: string;
  apikey: string;
  topic: string;
}

export function realtimeBlock(
  settings: { enabled?: boolean; realtime_enabled?: boolean } | undefined,
  topic: string | null | undefined,
  environment: string,
  env: { url?: string; apikey?: string },
): RealtimeBlock | undefined {
  if (settings?.enabled === false || settings?.realtime_enabled === false) return undefined;
  if (!topic || !env.url || !env.apikey) return undefined;
  return {
    url: env.url.replace(/^http/, "ws") + "/realtime/v1/websocket",
    apikey: env.apikey,
    topic: `rc:${topic}:${environment}`,
  };
}
