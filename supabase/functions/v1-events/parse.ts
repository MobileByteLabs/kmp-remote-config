// Parsing lives in its own module so it can be unit-tested without importing index.ts,
// whose top-level Deno.serve would start a listener during the test run.

/** UI kinds: one per showing / interaction of a config; recorded through record_event (impression table). */
export const UI_TYPES = ["impression", "dismiss", "ack", "action"] as const;
/** Analytics kinds (035): recorded in the `event` table and rolled up into metrics_daily. */
export const ANALYTICS_TYPES = ["fetch", "activate", "param_exposure", "custom", "kill_switch"] as const;
export const TYPES = [...UI_TYPES, ...ANALYTICS_TYPES] as const;
export type UiType = typeof UI_TYPES[number];
export type EventType = typeof TYPES[number];

export const FETCH_STATUSES = ["success", "failure", "throttled", "disabled"] as const;

export type UiEventIn = { event_id: string; type: UiType; config_id: string };
export type AnalyticsEventIn =
  | { event_id: string; type: "fetch"; status: typeof FETCH_STATUSES[number]; at: string | null }
  | { event_id: string; type: "activate" | "kill_switch"; at: string | null }
  | { event_id: string; type: "param_exposure"; param_key: string; experiment_id: string | null; variant_id: string | null; at: string | null }
  | { event_id: string; type: "custom"; name: string; params: Record<string, string | number | boolean>; at: string | null };
export type EventIn = UiEventIn | AnalyticsEventIn;

export const isUiEvent = (e: EventIn): e is UiEventIn => (UI_TYPES as readonly string[]).includes(e.type);

/** One request may not carry unbounded work; the client batches and retries. */
export const MAX_BATCH = 100;

const SNAKE = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_PARAMS = 10;
const PAST_MS = 7 * 86_400_000;
const FUTURE_MS = 5 * 60_000;

/**
 * A client clock is trusted only near now: a device that was offline for a day still reports
 * the right day, but a wrong clock cannot drop events years into the past or future — those
 * fall back to the server's receive time (null here).
 */
function clampAt(v: unknown, nowMs: number): string | null {
  const ms = typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
  if (!Number.isFinite(ms) || ms < nowMs - PAST_MS || ms > nowMs + FUTURE_MS) return null;
  return new Date(ms).toISOString();
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** undefined = present but not a uuid (reject the event); null = absent. */
const uuid = (v: unknown) => { const s = str(v); return s === null ? null : UUID.test(s) ? s : undefined; };

function parseOne(e: Record<string, unknown>, nowMs: number): EventIn | null {
  // event_id is REQUIRED: retry dedupe is per event, so without it a retried impression
  // is indistinguishable from a genuine second showing and max_impressions becomes a lie.
  const event_id = str(e.event_id);
  if (!event_id || typeof e.type !== "string" || !TYPES.includes(e.type as EventType)) return null;
  const type = e.type as EventType;
  const at = clampAt(e.at, nowMs);

  switch (type) {
    case "impression": case "dismiss": case "ack": case "action": {
      const config_id = uuid(e.config_id);
      return config_id ? { event_id, type, config_id } : null;
    }
    case "fetch":
      return (FETCH_STATUSES as readonly unknown[]).includes(e.status)
        ? { event_id, type, status: e.status as typeof FETCH_STATUSES[number], at } : null;
    case "activate": case "kill_switch":
      return { event_id, type, at };
    case "param_exposure": {
      const param_key = str(e.param_key);
      const experiment_id = uuid(e.experiment_id), variant_id = uuid(e.variant_id);
      if (!param_key || !SNAKE.test(param_key) || experiment_id === undefined || variant_id === undefined) return null;
      return { event_id, type, param_key, experiment_id, variant_id, at };
    }
    case "custom": {
      const name = str(e.name);
      if (!name || !SNAKE.test(name)) return null;
      const raw = e.params ?? {};
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
      const entries = Object.entries(raw as Record<string, unknown>);
      if (entries.length > MAX_PARAMS) return null;
      if (!entries.every(([k, v]) => SNAKE.test(k) && ["string", "number", "boolean"].includes(typeof v))) return null;
      return { event_id, type, name, params: Object.fromEntries(entries) as Record<string, string | number | boolean>, at };
    }
  }
}

export function parseEventBatch(
  body: unknown,
  nowMs: number = Date.now(),
): { device_id: string; events: EventIn[] } | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;

  const device = typeof b.device_id === "string" ? b.device_id.trim() : "";
  if (!device) return null;

  if (!Array.isArray(b.events) || b.events.length > MAX_BATCH) return null;

  const events: EventIn[] = [];
  for (const raw of b.events) {
    if (typeof raw !== "object" || raw === null) return null;
    const e = parseOne(raw as Record<string, unknown>, nowMs);
    if (!e) return null;
    events.push(e);
  }
  return { device_id: device, events };
}
