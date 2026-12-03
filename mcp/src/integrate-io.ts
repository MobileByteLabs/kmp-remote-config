/**
 * The disk + network half of integration, shared by `rconfig init` and the MCP tools.
 * integrate.ts decides WHAT to change; this reads the project, gets a key, writes the patch and
 * checks the result against the live plane.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { execFileSync } from "node:child_process"
import { homedir } from "node:os"
import * as ops from "./operations.ts"
import type { ApiClient } from "./operations.ts"
import { describePlan, detectProject, planIntegration, type Detection, type FileMap, type Plan } from "./integrate.ts"

export const DEFAULT_BASE_URL = "https://gohifhjcvsawcdhcpbkw.supabase.co/functions/v1"

const SKIP = new Set(["node_modules", ".git", "build", ".gradle", "dist", "DerivedData", "Pods", ".next", ".idea", ".build"])
const WANTED = /(^|\/)(build\.gradle(\.kts)?|settings\.gradle(\.kts)?|package\.json|Package\.swift|project\.pbxproj)$|\.swift$|(^|\/)src\/[^/]+$/

/** The files that decide the project type, at most 6 levels deep. */
export function readProject(dir: string): FileMap {
  const out: FileMap = {}
  const walk = (d: string, depth: number) => {
    if (depth > 6) return
    for (const name of readdirSync(d)) {
      if (SKIP.has(name) || name.startsWith(".")) continue
      const p = join(d, name)
      const rel = relative(dir, p)
      let st
      try { st = statSync(p) } catch { continue }
      if (st.isDirectory()) walk(p, depth + 1)
      else if (WANTED.test(rel) && st.size < 512_000) out[rel] = readFileSync(p, "utf8")
    }
  }
  walk(dir, 0)
  return out
}

const PLATFORMS: Record<Detection["type"], string[]> = {
  kmp: ["android", "ios", "desktop", "web"], android: ["android"], ios: ["ios"], desktop: ["desktop"], web: ["web"],
}

const fail = (r: unknown): string | null =>
  r && typeof r === "object" && "error" in (r as object) ? String((r as { error: unknown }).error) : null

/**
 * With an access token: create the product (or reuse the one with this slug), take its key, and add
 * the `welcome_message` sample parameter, published, so the very first fetch returns a live value.
 */
/**
 * SHA-256 of this machine's Android debug certificate, or null when there is no debug keystore or
 * no `keytool`. Registration needs an Android fingerprint (055), and this is the one certificate
 * every local build is signed with — so the first `./gradlew installDebug` works without the
 * developer having to look anything up. Upload and Play app-signing fingerprints still have to
 * be added by a person: they are not on this machine.
 */
export function debugFingerprint(keystore = join(homedir(), ".android", "debug.keystore")): string | null {
  try {
    const out = execFileSync("keytool", ["-list", "-v", "-keystore", keystore, "-storepass", "android", "-alias", "androiddebugkey"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
    return out.match(/SHA-?256:\s*([0-9A-F:]{95})/i)?.[1].toUpperCase() ?? null
  } catch {
    return null
  }
}

export async function provisionWithToken(
  db: ApiClient, token: string, d: Detection, packageName: string, name?: string, certDigests?: string[],
) {
  const display = name ?? packageName.split(".").pop() ?? packageName
  const slug = display.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
  let appId: string
  let key: string | undefined
  const platforms = PLATFORMS[d.type]
  const debug = platforms.includes("android") && !certDigests?.length ? debugFingerprint() : null
  const cert_digests = certDigests?.length ? certDigests : debug ? [debug] : undefined
  const made = await ops.onboardApp(db, token, { display_name: display, bundle_id: packageName, platforms, cert_digests })
  const err = fail(made)
  if (!err) {
    const m = made as { app_id: string; keys: { environment: string; key: string }[] }
    appId = m.app_id
    key = m.keys.find((k) => k.environment === "live")?.key ?? m.keys[0]?.key
  } else if (/already exists/.test(err)) {
    const apps = await ops.listApps(db, token)
    if (fail(apps)) throw new Error(fail(apps)!)
    const hit = (apps as { id: string; slug: string }[]).find((a) => a.slug === slug)
    if (!hit) throw new Error(err)
    appId = hit.id
    const keys = await ops.listKeys(db, token, appId)
    if (fail(keys)) throw new Error(fail(keys)!)
    key = (keys as { key: string; environment: string; revoked_at: string | null }[])
      .filter((k) => !k.revoked_at).sort((a, b) => (a.environment === "live" ? -1 : 1) - (b.environment === "live" ? -1 : 1))[0]?.key
  } else {
    throw new Error(err)
  }
  if (!key) throw new Error("the product has no active key — create one under Keys")

  const created = await ops.createParameter(db, token, appId, { key: "welcome_message", type: "string", default_value: "Hello from rconfig" })
  const createdErr = fail(created)
  if (!createdErr) {
    const pub = await ops.publish(db, token, appId, undefined, "rconfig init: welcome_message")
    if (fail(pub)) throw new Error(fail(pub)!)
  } else if (!/already has a parameter/.test(createdErr)) {
    throw new Error(createdErr)
  }
  return { appId, key }
}

export type IntegrateOptions = {
  dir: string
  key?: string
  token?: string
  db?: ApiClient
  packageName?: string
  name?: string
  /** Android signing fingerprints to register. Omitted: this machine's debug certificate. */
  certDigests?: string[]
  appVersion?: string
  dryRun?: boolean
}

export type IntegrateResult = { plan: Plan; written: string[]; appId?: string; key: string; summary: string }

export async function integrateProject(o: IntegrateOptions): Promise<IntegrateResult> {
  const files = readProject(o.dir)
  const d = detectProject(files)
  if (!d) throw new Error("no Gradle, Xcode/SPM or package.json project found here")
  const packageName = o.packageName ?? d.packageName
  if (!packageName) throw new Error("could not read the package / bundle id — pass it explicitly")

  let key = o.key
  let appId: string | undefined
  if (!key) {
    if (!o.token || !o.db) throw new Error("give a publishable key (rck_…) or an access token (rcp_…)")
    if (o.dryRun) key = "rck_live_(issued on the real run)"
    else ({ appId, key } = await provisionWithToken(o.db, o.token, d, packageName, o.name, o.certDigests))
  }
  if (!/^rck_/.test(key)) throw new Error("the key must be a publishable key (rck_…)")

  const plan = planIntegration(files, d, { key, packageName, appVersion: o.appVersion })
  const written: string[] = []
  if (!o.dryRun) {
    for (const p of plan.patches) {
      const target = join(o.dir, p.path)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, p.after)
      written.push(p.path)
    }
  }
  return { plan, written, appId, key, summary: describePlan(plan) }
}

/** A real /v1-configs request as the integrated app would make it — what the app will actually get. */
export async function verifyIntegration(o: { key: string; packageName: string; platform: string; baseUrl?: string; cert?: string }) {
  const res = await fetch(`${o.baseUrl ?? DEFAULT_BASE_URL}/v1-configs`, {
    headers: {
      "X-RC-Key": o.key, "X-RC-Package": o.packageName, "X-RC-Platform": o.platform,
      "X-RC-SDK-Version": "5.0.4", "X-RC-App-Version": "1.0.0", "X-RC-Device": "rconfig-verify",
      ...(o.cert ? { "X-RC-Cert": o.cert } : {}),
    },
  })
  const body = await res.json().catch(() => ({})) as { error?: string; parameters?: Record<string, unknown>; configs?: unknown[] }
  return res.ok
    ? { ok: true as const, status: res.status, parameters: body.parameters ?? {}, configs: (body.configs ?? []).length }
    : { ok: false as const, status: res.status, error: body.error ?? `HTTP ${res.status}` }
}
