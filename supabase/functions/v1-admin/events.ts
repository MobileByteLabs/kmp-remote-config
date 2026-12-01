import { parseEventBatch } from "../v1-events/parse.ts";

/** The event kinds a backend reports (049): exposures and goal events. UI kinds belong to app surfaces. */
const SERVER_KINDS = new Set(["param_exposure", "custom"]);

/**
 * Validate a backend's `record_events` args with the very parser /v1-events uses, so both doors
 * accept the same events. Returns the args with the events normalised, or null when any event is
 * malformed or of a kind a backend may not send. Authorization stays in rconfig_api.
 */
export function normaliseServerEvents(args: unknown): Record<string, unknown> | null {
  if (typeof args !== "object" || args === null) return null;
  const a = args as Record<string, unknown>;
  const batch = parseEventBatch({ device_id: a.device_id, events: a.events });
  if (!batch || batch.events.length === 0 || batch.events.some((e) => !SERVER_KINDS.has(e.type))) return null;
  return { ...a, device_id: batch.device_id, events: batch.events };
}

/** The database's plan-limit refusal (053): check_violation carrying the `plan limit:` message. */
export function isPlanLimit(error: { code?: string; message?: string }): boolean {
  return error.code === "23514" && (error.message ?? "").startsWith("plan limit:");
}
