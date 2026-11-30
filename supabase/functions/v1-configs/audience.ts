export interface ConfigRow {
  id: string;
  template_id: string;
  payload: unknown;
  display: string;
  screens: string[];
  platforms: string[];
  min_app_version: string | null;
  max_app_version: string | null;
  priority: number;
  is_dismissible: boolean;
  max_impressions: number;
  cooldown_hours: number;
  version: number;
}

export interface TemplateRow {
  id: string;
  version: number;
  renders_ui: boolean;
  requires_ack: boolean;
  min_sdk_version: string;
}

export interface AudienceContext {
  platform: string | null;
  appVersion: string | null;
  sdkVersion: string | null;
  screen: string | null;
}

/** Numeric-segment compare. Returns <0, 0, >0. Missing segments count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((s) => parseInt(s, 10) || 0);
  const pb = b.split(".").map((s) => parseInt(s, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * AUDIENCE only — platform, screen, version window. Schedule and is_enabled are filtered
 * in SQL; per-device frequency (impression cap, cooldown, dismissed) stays on the client
 * because that is device-local state and must work offline.
 */
export function matchesAudience(c: ConfigRow, ctx: AudienceContext): boolean {
  // An omitted `screen` matches ONLY untargeted configs: an untargeted caller gets
  // untargeted configs. Matching everything would leak a screen-targeted promo onto every
  // surface; matching nothing would silently stop app-wide announcements on an older SDK.
  if (c.screens.length > 0) {
    if (!ctx.screen || !c.screens.includes(ctx.screen)) return false;
  }
  if (c.platforms.length > 0) {
    if (!ctx.platform || !c.platforms.includes(ctx.platform)) return false;
  }
  const min = c.min_app_version?.trim() || null;
  const max = c.max_app_version?.trim() || null;
  if (min || max) {
    // FAIL CLOSED on an unknown app version: a version-TARGETED config must never show
    // where we cannot confirm the device is inside the window, or a Play-Store update
    // gate leaks onto desktop and web.
    const v = ctx.appVersion?.trim();
    if (!v) return false;
    if (min && compareVersions(v, min) < 0) return false;
    if (max && compareVersions(v, max) > 0) return false;
  }
  return true;
}

/**
 * True when this build's SDK can render the template. Unknown SDK version fails closed —
 * the same reasoning as the version window: without knowing what the client can do, the
 * safe answer is to send nothing rather than a shape it may blank the screen on.
 */
export function sdkCanRender(t: TemplateRow, sdkVersion: string | null): boolean {
  const v = sdkVersion?.trim();
  if (!v) return false;
  return compareVersions(v, t.min_sdk_version) >= 0;
}

export interface WireConfig {
  id: string;
  template: string;
  template_version: number;
  display: string;
  payload: unknown;
  priority: number;
  renders_ui: boolean;
  requires_ack: boolean;
  version: number;
  is_dismissible?: boolean;
  max_impressions?: number;
  cooldown_hours?: number;
}

export function toWireConfig(c: ConfigRow, t: TemplateRow): WireConfig {
  const w: WireConfig = {
    id: c.id,
    template: t.id,
    template_version: t.version,
    display: c.display,
    payload: c.payload,
    priority: c.priority,
    renders_ui: t.renders_ui,
    requires_ack: t.requires_ack,
    version: c.version,
  };
  // Frequency only means something for a config that renders. Emitting caps for a feature
  // flag invites a client to "cap" something that never appears.
  if (t.renders_ui) {
    w.is_dismissible = c.is_dismissible;
    w.max_impressions = c.max_impressions;
    w.cooldown_hours = c.cooldown_hours;
  }
  return w;
}

// ── targeting signals (027) ──────────────────────────────────────────────────────────────────

/** The audience fields the SDK sends as headers, beyond platform / app version / screen. */
export interface Targeting {
  build: string | null;
  os_version: string | null;
  country: string | null;
  locale: string | null;
  first_open: number | null;
  device: string | null;
  signals: Record<string, unknown>;
}

const SIGNALS_MAX_BYTES = 1024;
const SIGNALS_MAX_KEYS = 20;

const header = (h: Headers, name: string) => h.get(name)?.trim() || null;

/**
 * `X-RC-Signals` is base64url(JSON object). Anything else — bad encoding, not an object, over
 * 1 KB or over 20 keys — becomes {} rather than an error: a host app's malformed custom signal
 * must cost it targeting, never its whole config response. The SDK enforces the same caps before
 * sending, so this only ever trims a misbehaving client.
 */
function parseSignals(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const json = atob(raw.replaceAll("-", "+").replaceAll("_", "/"));
    if (json.length > SIGNALS_MAX_BYTES) return {};
    const v = JSON.parse(json);
    if (v === null || typeof v !== "object" || Array.isArray(v)) return {};
    if (Object.keys(v).length > SIGNALS_MAX_KEYS) return {};
    return v as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Country comes from the SDK (`X-RC-Country`, the device region). Supabase's edge runtime forwards
 * no geo header — probed 2026-11-28: cf-connecting-ip, x-forwarded-for, cf-ray, but no cf-ipcountry —
 * so there is no server-side source to prefer. Anything but two letters is treated as unknown.
 */
export function parseTargeting(h: Headers): Targeting {
  const country = header(h, "X-RC-Country");
  const firstOpen = Number(header(h, "X-RC-First-Open"));
  return {
    build: header(h, "X-RC-Build"),
    os_version: header(h, "X-RC-OS-Version"),
    country: country && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : null,
    locale: header(h, "X-RC-Locale"),
    first_open: Number.isFinite(firstOpen) && firstOpen > 0 ? firstOpen : null,
    device: header(h, "X-RC-Device"),
    signals: parseSignals(header(h, "X-RC-Signals")),
  };
}

const DEVICE_SPECIFIC = ["percentile", "signals", "first_open_after", "first_open_before"];

/**
 * True when a published parameter snapshot holds a predicate whose result depends on the
 * individual device rather than on headers listed in `Vary`. Such a response must not be served
 * from a shared cache, for the same reason a partial config rollout must not.
 */
export function usesDeviceSpecificTargeting(parameters: unknown): boolean {
  if (!Array.isArray(parameters)) return false;
  return parameters.some((p) =>
    (Array.isArray(p?.overrides) ? p.overrides : []).some((o: { condition?: { predicate?: Record<string, unknown> } }) =>
      DEVICE_SPECIFIC.some((k) => o?.condition?.predicate != null && k in o.condition.predicate)
    )
  );
}

/**
 * `{group: [keys]}` from the published parameter snapshot (029), keys sorted so the response is
 * byte-stable across identical publishes. Ungrouped parameters appear in no group.
 */
export function parameterGroups(parameters: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!Array.isArray(parameters)) return out;
  for (const p of parameters) {
    const g = typeof p?.group === "string" && p.group ? p.group : null;
    if (g && typeof p.key === "string") (out[g] ??= []).push(p.key);
  }
  for (const g of Object.keys(out)) out[g].sort();
  return out;
}

/** The published parameters a device may see: everything except `server_only` ones (048). */
export function deviceOnly(parameters: unknown): unknown[] {
  return Array.isArray(parameters) ? parameters.filter((p) => p?.server_only !== true) : [];
}
