import { assertEquals } from "jsr:@std/assert@1";
import { checkRegistration, normalizeFingerprint, type Registration, resolveIdentity } from "./identity.ts";

// What a normally onboarded app has since 055: its package registered on every platform.
const REGISTERED: Registration[] = ["android", "ios", "desktop", "web"].map((platform) => ({
  platform,
  bundle_id: "com.example.app",
  cert_fingerprints: [],
  origins: [],
}));

// Stub for the two lookups resolveIdentity performs: the `app_key` row and the product's
// registered platforms (041).
function dbStub(row: Record<string, unknown> | null, regs: Registration[] = REGISTERED) {
  return {
    from: (table: string) =>
      table === "app_platform"
        ? { select: () => ({ eq: () => Promise.resolve({ data: regs, error: null }) }) }
        : {
          select: () => ({
            eq: () => ({
              is: () => ({
                maybeSingle: () => Promise.resolve({ data: row, error: null }),
              }),
            }),
          }),
        },
    // deno-lint-ignore no-explicit-any
  } as any;
}

const KEY_ROW = {
  id: "k1",
  app_id: "a1",
  environment: "live",
  platform: "android",
  bundle_id: "com.example.app",
  cert_digests: ["AA:BB"],
  attestation_policy: "preferred",
  rate_limit_per_min: 60,
};

function headers(extra: Record<string, string> = {}) {
  return new Headers({
    "X-RC-Key": "rck_live_x",
    "X-RC-Package": "com.example.app",
    "X-RC-Cert": "AA:BB",
    "X-RC-Platform": "android",
    "X-RC-SDK-Version": "4.0.0",
    ...extra,
  });
}

Deno.test("resolves a valid key", async () => {
  const r = await resolveIdentity(dbStub(KEY_ROW), headers());
  assertEquals("appId" in r, true);
});

Deno.test("missing key → 403 key_missing", async () => {
  const h = headers();
  h.delete("X-RC-Key");
  assertEquals(await resolveIdentity(dbStub(KEY_ROW), h), { status: 403, code: "key_missing" });
});

// Review Focus #3 — a revoked key must 403, never an empty list. An empty list reads as
// "nothing to show" and the integrator never learns the key is dead. The query filters on
// `revoked_at IS NULL`, so a revoked key returns no row — indistinguishable from unknown,
// which is the correct posture: both are "this key cannot be used".
Deno.test("revoked or unknown key → 403 key_invalid", async () => {
  assertEquals(await resolveIdentity(dbStub(null), headers()), { status: 403, code: "key_invalid" });
});

Deno.test("package mismatch → 403 package_mismatch", async () => {
  assertEquals(
    await resolveIdentity(dbStub(KEY_ROW), headers({ "X-RC-Package": "com.evil.app" })),
    { status: 403, code: "package_mismatch" },
  );
});

Deno.test("cert digest not in the registered set → 403 cert_mismatch", async () => {
  assertEquals(
    await resolveIdentity(dbStub(KEY_ROW), headers({ "X-RC-Cert": "ZZ:ZZ" })),
    { status: 403, code: "cert_mismatch" },
  );
});

Deno.test("cert is not required on a platform that has none", async () => {
  const row = { ...KEY_ROW, platform: "ios", cert_digests: [] };
  const h = headers({ "X-RC-Platform": "ios" });
  h.delete("X-RC-Cert");
  assertEquals("appId" in await resolveIdentity(dbStub(row), h), true);
});

// M7 — app_key.platform read like a constraint and was advisory: a key pinned to `android`
// could present X-RC-Platform: web and receive web-targeted configs. Low impact (the
// content is public by design) but a column that looks like a constraint should be one.
Deno.test("platform mismatch against a pinned key → 403 platform_mismatch", async () => {
  assertEquals(
    await resolveIdentity(dbStub(KEY_ROW), headers({ "X-RC-Platform": "web" })),
    { status: 403, code: "platform_mismatch" },
  );
});

Deno.test("a key with no pinned platform accepts any asserted platform", async () => {
  const row = { ...KEY_ROW, platform: null, cert_digests: [] };
  const h = headers({ "X-RC-Platform": "web" });
  h.delete("X-RC-Cert");
  assertEquals("appId" in await resolveIdentity(dbStub(row), h), true);
});

// ── One key per app (migration 021) ─────────────────────────────────────────────────────────
// A single platform-agnostic key now serves every target of a Kotlin Multiplatform app. The
// cert-digest check had to be scoped to callers asserting android, and these pin both halves of
// that: the one way the change could break a working app, and the protection it must not lose.

Deno.test("a shared key with android digests still serves a non-android caller", async () => {
  // THE regression risk in one-key-per-app. iOS, desktop and web never send X-RC-Cert, so a
  // digest check driven by the KEY alone would 403 every one of them the moment the app moved
  // off per-platform keys — and the operator's only clue would be cert_mismatch on a platform
  // that has no certificates at all.
  const shared = { ...KEY_ROW, platform: null };
  const h = new Headers({
    "X-RC-Key": "rck_live_x",
    "X-RC-Package": "com.example.app",
    "X-RC-Platform": "ios",
    "X-RC-SDK-Version": "4.0.0",
  });
  const r = await resolveIdentity(dbStub(shared), h);
  assertEquals("appId" in r, true);
});

Deno.test("a shared key still enforces digests against an android caller", async () => {
  // The protection the scoping must not give away: an honest android caller presenting the
  // wrong signing certificate is still refused.
  const shared = { ...KEY_ROW, platform: null };
  const r = await resolveIdentity(dbStub(shared), headers({ "X-RC-Cert": "ZZ:ZZ" }));
  assertEquals(r, { status: 403, code: "cert_mismatch" });
});

Deno.test("a shared key accepts every platform the app ships on", async () => {
  // `platform: null` means "any" — the property that let one key replace five.
  const shared = { ...KEY_ROW, platform: null, cert_digests: [] };
  for (const p of ["android", "ios", "desktop", "web", "wasm"]) {
    const h = new Headers({
      "X-RC-Key": "rck_live_x",
      "X-RC-Package": "com.example.app",
      "X-RC-Platform": p,
      "X-RC-SDK-Version": "4.0.0",
    });
    const r = await resolveIdentity(dbStub(shared), h);
    assertEquals("appId" in r, true, `${p} was refused by an all-platform key`);
  }
});

// 034: a key targets one environment; a key row from before 034 (no column) reads as prod.
Deno.test("resolves the key's target environment", async () => {
  const r = await resolveIdentity(dbStub({ ...KEY_ROW, target_environment: "dev" }), headers());
  if ("status" in r) throw new Error(`unexpected ${r.code}`);
  assertEquals(r.targetEnvironment, "dev");
});

Deno.test("a key without a target environment serves prod", async () => {
  const r = await resolveIdentity(dbStub(KEY_ROW), headers());
  if ("status" in r) throw new Error(`unexpected ${r.code}`);
  assertEquals(r.targetEnvironment, "prod");
});

const REG: Registration = { platform: "android", bundle_id: "com.example.app", cert_fingerprints: [], origins: [] };

Deno.test("no registration → refused (055: registration is required)", () => {
  assertEquals(checkRegistration([], headers({ "X-RC-Package": "anything" })), "app_not_registered");
});

Deno.test("an unregistered package or platform is refused", () => {
  assertEquals(checkRegistration([REG], headers({ "X-RC-Package": "com.thief.app" })), "app_not_registered");
  assertEquals(checkRegistration([REG], headers({ "X-RC-Platform": "ios" })), "app_not_registered");
  assertEquals(checkRegistration([REG], headers()), null);
});

Deno.test("android fingerprints: SHA-256 or SHA-1 in any format must match one registered", () => {
  const sha256 = "aa:bb:cc";
  const reg = { ...REG, cert_fingerprints: ["AABBCC", "11:22"] };
  assertEquals(checkRegistration([reg], headers({ "X-RC-Cert": sha256 })), null);
  assertEquals(checkRegistration([reg], headers({ "X-RC-Cert": "DE:AD", "X-RC-Cert-SHA1": "1122" })), null);
  assertEquals(checkRegistration([reg], headers({ "X-RC-Cert": "DE:AD" })), "cert_mismatch");
  const h = headers();
  h.delete("X-RC-Cert");
  assertEquals(checkRegistration([reg], h), "cert_mismatch");
});

Deno.test("web origins are enforced for browsers; wasm counts as web", () => {
  const reg = { platform: "web", bundle_id: "com.example.app", cert_fingerprints: [], origins: ["https://app.example.com"] };
  const web = (o?: string) => headers({ "X-RC-Platform": "wasm", ...(o ? { Origin: o } : {}) });
  assertEquals(checkRegistration([reg], web("https://app.example.com")), null);
  assertEquals(checkRegistration([reg], web("https://evil.example")), "origin_not_allowed");
  assertEquals(checkRegistration([reg], web()), null);
});

Deno.test("fingerprints normalise", () => {
  assertEquals(normalizeFingerprint("ab cd-EF"), "AB:CD:EF");
});

Deno.test("resolveIdentity applies the registration", async () => {
  const r = await resolveIdentity(dbStub(KEY_ROW, [{ ...REG, bundle_id: "com.other" }]), headers());
  assertEquals(r, { status: 403, code: "app_not_registered" });
});

Deno.test("a rotated key stops after its grace period", async () => {
  const past = { ...KEY_ROW, expires_at: new Date(Date.now() - 1000).toISOString() };
  const future = { ...KEY_ROW, expires_at: new Date(Date.now() + 60_000).toISOString() };
  assertEquals(await resolveIdentity(dbStub(past), headers()), { status: 403, code: "key_invalid" });
  assertEquals("appId" in await resolveIdentity(dbStub(future), headers()), true);
});
