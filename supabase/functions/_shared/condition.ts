/**
 * Condition predicate evaluator — the TypeScript twin of SQL `public.condition_matches`.
 *
 * Serving evaluates conditions in SQL (over the published snapshot). This copy exists for the
 * places that cannot call the database per evaluation — the server-side evaluator and previews —
 * and `contract/condition-vectors.json` holds both to one truth table (condition_test.ts here,
 * condition_vectors_test.sql there). Change a rule in one place and the other side's test fails.
 *
 * Every key is optional and an absent key (or an empty array) means "no constraint". A PRESENT
 * key whose audience value is unknown fails closed: a condition that targets "India" must never
 * match a device whose country we could not read.
 */
import { compareVersions } from "../v1-configs/audience.ts";
import { rolloutBucket } from "../v1-configs/rollout.ts";

export type Signal = { key: string; op: string; value: unknown };

export interface Predicate {
  platforms?: string[];
  screens?: string[];
  min_app_version?: string;
  max_app_version?: string;
  min_build?: number;
  max_build?: number;
  min_os_version?: string;
  max_os_version?: string;
  countries?: string[];
  languages?: string[];
  signals?: Signal[];
  first_open_after?: string;
  first_open_before?: string;
  starts_at?: string;
  ends_at?: string;
  percentile?: number;
}

export interface Audience {
  platform?: string | null;
  screen?: string | null;
  app_version?: string | null;
  build?: number | string | null;
  os_version?: string | null;
  country?: string | null;
  locale?: string | null;
  signals?: Record<string, unknown> | null;
  first_open?: number | null;     // epoch ms, recorded by the SDK on first launch
  device?: string | null;
  bucket_seed?: string | null;    // `<app_id>:<parameter key>` — set by the resolver, never the client
  at?: string | null;             // clock override for tests; production audiences never carry it
}

/** Same bucket the config rollout uses, so "percentile 10" means what "rollout 10%" means. */
export function percentileBucket(seed: string, device: string): number {
  return rolloutBucket(seed, device);
}

const has = (a: unknown[] | undefined): a is unknown[] => Array.isArray(a) && a.length > 0;

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Text form used for eq/ne/in: a string compares by content, anything else by its JSON. */
function text(v: unknown): string {
  return typeof v === "string" ? v : JSON.stringify(v);
}

const normLocale = (l: string) => l.trim().toLowerCase().replaceAll("_", "-");

function signalHolds(s: Signal, signals: Record<string, unknown>): boolean {
  if (!(s.key in signals)) return false; // missing fails closed, even for `ne`
  const got = signals[s.key];
  switch (s.op) {
    case "eq": return text(got) === text(s.value);
    case "ne": return text(got) !== text(s.value);
    case "in": return Array.isArray(s.value) && s.value.some((x) => text(x) === text(got));
    case "contains": return typeof got === "string" && typeof s.value === "string" && got.includes(s.value);
    case "gt": case "gte": case "lt": case "lte": {
      const a = num(got), b = num(s.value);
      if (a === null || b === null) return false;
      return s.op === "gt" ? a > b : s.op === "gte" ? a >= b : s.op === "lt" ? a < b : a <= b;
    }
    default: return false; // an op this evaluator does not know cannot be assumed to hold
  }
}

export function conditionMatches(p: Predicate, a: Audience, nowMs: number = Date.now()): boolean {
  if (has(p.platforms) && (!a.platform || !p.platforms.includes(a.platform))) return false;
  if (has(p.screens) && (!a.screen || !p.screens.includes(a.screen))) return false;

  if (p.min_app_version || p.max_app_version) {
    const v = a.app_version?.trim();
    if (!v) return false;
    if (p.min_app_version && compareVersions(v, p.min_app_version) < 0) return false;
    if (p.max_app_version && compareVersions(v, p.max_app_version) > 0) return false;
  }

  if (p.min_build != null || p.max_build != null) {
    const b = num(a.build);
    if (b === null) return false;
    if (p.min_build != null && b < p.min_build) return false;
    if (p.max_build != null && b > p.max_build) return false;
  }

  if (p.min_os_version || p.max_os_version) {
    const v = a.os_version?.trim();
    if (!v) return false;
    if (p.min_os_version && compareVersions(v, p.min_os_version) < 0) return false;
    if (p.max_os_version && compareVersions(v, p.max_os_version) > 0) return false;
  }

  if (has(p.countries)) {
    const c = a.country?.trim().toUpperCase();
    if (!c || !p.countries.some((x) => x.toUpperCase() === c)) return false;
  }

  if (has(p.languages)) {
    if (!a.locale) return false;
    const loc = normLocale(a.locale);
    const primary = loc.split("-")[0];
    // "en" matches any English locale; "pt-BR" matches only Brazilian Portuguese.
    const ok = p.languages.some((x) => {
      const want = normLocale(x);
      return want.includes("-") ? want === loc : want === primary;
    });
    if (!ok) return false;
  }

  if (has(p.signals)) {
    const sig = a.signals ?? {};
    if (!p.signals.every((s) => signalHolds(s, sig))) return false;
  }

  if (p.first_open_after || p.first_open_before) {
    const f = num(a.first_open);
    if (f === null) return false;
    if (p.first_open_after && f < Date.parse(p.first_open_after)) return false;
    if (p.first_open_before && f >= Date.parse(p.first_open_before)) return false;
  }

  const now = a.at ? Date.parse(a.at) : nowMs;
  if (p.starts_at && now < Date.parse(p.starts_at)) return false;
  if (p.ends_at && now >= Date.parse(p.ends_at)) return false;

  if (p.percentile != null) {
    if (p.percentile >= 100) return true;
    if (p.percentile <= 0 || !a.device || !a.bucket_seed) return false;
    if (percentileBucket(a.bucket_seed, a.device) >= p.percentile) return false;
  }

  return true;
}
