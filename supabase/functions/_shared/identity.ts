// deno-lint-ignore-file no-explicit-any
export type AttestationPolicy = "required" | "preferred" | "off";

export interface Identity {
  appId: string;
  keyId: string;
  environment: "live" | "test";
  /** Which drafts/versions this key reads (034). Distinct from `environment`, the key's live/test kind. */
  targetEnvironment: "dev" | "staging" | "prod";
  platform: string | null;
  attestationPolicy: AttestationPolicy;
  rateLimitPerMin: number;
}

export interface IdentityError {
  status: 403;
  code: string;
}

export function isIdentityError(x: Identity | IdentityError): x is IdentityError {
  return (x as IdentityError).status === 403;
}

/**
 * Resolves the publishable key to an app and verifies the caller's asserted identity.
 *
 * The Edge Function runs as service_role, so RLS is bypassed and THIS is the authorization
 * boundary: every downstream query must be scoped by the returned appId. Nothing below
 * this function re-checks tenancy.
 */
export async function resolveIdentity(
  db: any,
  h: Headers,
): Promise<Identity | IdentityError> {
  const key = h.get("X-RC-Key")?.trim();
  if (!key) return { status: 403, code: "key_missing" };

  const { data, error } = await db
    .from("app_key")
    .select(
      "id, app_id, environment, target_environment, platform, bundle_id, cert_digests, attestation_policy, rate_limit_per_min, expires_at",
    )
    .eq("key", key)
    // A revoked key returns no row, so it is indistinguishable from an unknown one —
    // which is the right posture: both mean "this key cannot be used". Critically this
    // is a 403, not an empty config list; an empty list reads as "nothing to show" and
    // the integrator never learns the key is dead.
    .is("revoked_at", null)
    .maybeSingle();

  if (error || !data) return { status: 403, code: "key_invalid" };
  // A rotated key keeps working through its grace period, then stops — same answer as revoked.
  if (data.expires_at && Date.parse(data.expires_at) <= Date.now()) return { status: 403, code: "key_invalid" };

  const pkg = h.get("X-RC-Package")?.trim();
  if (data.bundle_id && data.bundle_id !== pkg) {
    return { status: 403, code: "package_mismatch" };
  }

  // app_key.platform is a CONSTRAINT, not a hint. It previously read like one and was
  // advisory: a key pinned to `android` could assert X-RC-Platform: web and receive
  // web-targeted configs. A null platform still means "any".
  if (data.platform) {
    const asserted = h.get("X-RC-Platform")?.trim();
    if (asserted !== data.platform) return { status: 403, code: "platform_mismatch" };
  }

  // Only Android reports a signing certificate, so the digest check is scoped to callers
  // ASSERTING android — not merely to keys that happen to carry digests.
  //
  // It used to key off the key alone, which was correct while every key was pinned to one
  // platform: only the android key had digests, so only android callers met the check. Once a
  // single key serves the whole app (migration 021) that same rule rejects every iOS, desktop
  // and web caller, because none of them send `X-RC-Cert` — the one way one-key-per-app could
  // break a working integration.
  //
  // Scoping to the asserted platform is not a weakening. A caller willing to lie about its
  // platform could always have asserted a different one and presented that platform's key; the
  // digest binding only ever protected callers who were honestly android. Play Integrity and
  // App Attest are what actually bind a caller to a build, and they run in the attestation gate.
  const digests: string[] = data.cert_digests ?? [];
  const assertedPlatform = h.get("X-RC-Platform")?.trim();
  if (digests.length > 0 && assertedPlatform === "android") {
    const cert = h.get("X-RC-Cert")?.trim();
    if (!cert || !digests.includes(cert)) return { status: 403, code: "cert_mismatch" };
  }

  // The product's registered platforms (041), required since 055.
  const { data: regs } = await db
    .from("app_platform")
    .select("platform, bundle_id, cert_fingerprints, origins")
    .eq("app_id", data.app_id);
  const reg = checkRegistration(regs ?? [], h);
  if (reg) return { status: 403, code: reg };

  return {
    appId: data.app_id,
    keyId: data.id,
    environment: data.environment,
    targetEnvironment: data.target_environment ?? "prod",
    platform: data.platform ?? null,
    attestationPolicy: data.attestation_policy,
    rateLimitPerMin: data.rate_limit_per_min,
  };
}

export interface Registration {
  platform: string;
  bundle_id: string;
  cert_fingerprints: string[] | null;
  origins: string[] | null;
}

/** `AA:BB:…` uppercase, whatever separators or case the operator or SDK used. */
export function normalizeFingerprint(fp: string): string {
  const hex = fp.replace(/[^0-9a-fA-F]/g, "").toUpperCase();
  return hex.match(/.{2}/g)?.join(":") ?? "";
}

/**
 * The request against the product's registration, or null when it passes.
 *
 * Package and Android fingerprint are headers the SDK sends, so this stops the publishable key
 * being reused by ANOTHER app as-is — it does not stop a determined caller who copies the headers
 * too; only attestation proves the binary. A web `Origin` is different: the browser sets it and
 * page script cannot, so a registered origin list is enforced for real in browsers.
 */
export function checkRegistration(regs: Registration[], h: Headers): string | null {
  // No registration is a refusal, not a pass (055): issuing a key registers the app, so an app
  // without one is misconfigured, and serving it meant serving anyone who held its key.
  if (regs.length === 0) return "app_not_registered";
  const raw = h.get("X-RC-Platform")?.trim() ?? "";
  const platform = raw === "wasm" ? "web" : raw;
  const pkg = h.get("X-RC-Package")?.trim() ?? "";
  const matches = regs.filter((r) => r.platform === platform && r.bundle_id === pkg);
  if (matches.length === 0) return "app_not_registered";

  if (platform === "android") {
    const allowed = new Set(matches.flatMap((r) => r.cert_fingerprints ?? []).map(normalizeFingerprint));
    if (allowed.size > 0) {
      const sent = [h.get("X-RC-Cert"), h.get("X-RC-Cert-SHA1")].filter((x): x is string => !!x).map(normalizeFingerprint);
      if (!sent.some((fp) => allowed.has(fp))) return "cert_mismatch";
    }
  }
  if (platform === "web") {
    const origins = matches.flatMap((r) => r.origins ?? []);
    const origin = h.get("Origin");
    // Only browsers send Origin; a server-side caller has none and is not a browser app.
    if (origins.length > 0 && origin && !origins.includes(origin)) return "origin_not_allowed";
  }
  return null;
}
