import { strict as assert } from "node:assert"
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join, relative } from "node:path"
import { test } from "node:test"
import { applyPlan, describePlan, detectProject, planIntegration, type FileMap } from "../src/integrate.ts"

const FIXTURES = new URL("../../cli/test/fixtures/", import.meta.url).pathname

function load(dir: string): FileMap {
  const out: FileMap = {}
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n)
      if (statSync(p).isDirectory()) walk(p)
      else if (n !== "expected.patch") out[relative(dir, p)] = readFileSync(p, "utf8")
    }
  }
  walk(dir)
  return out
}

const CASES = [
  { type: "kmp", pkg: "com.example.shop", created: "shared/src/commonMain/kotlin/rconfig/RConfigSetup.kt", dep: "cmp-remote-config:5.0.0" },
  { type: "kmp", dir: "kmp-koin-compose", di: "koin", ui: "compose", pkg: "com.example.trips", created: "composeApp/src/commonMain/kotlin/rconfig/RConfigSetup.kt", dep: "cmp-remote-config-compose:5.0.0" },
  { type: "android", dir: "android-hilt-compose", di: "hilt", ui: "compose", pkg: "com.example.reader", created: "app/src/main/kotlin/rconfig/RConfigSetup.kt", dep: "lifecycle-process" },
  { type: "android", dir: "android-koin-views", di: "koin", ui: "views", pkg: "com.example.notes", created: "app/src/main/kotlin/rconfig/RConfigSetup.kt", dep: "ktor-client-okhttp" },
  { type: "android", dir: "android-dagger-views", di: "dagger", ui: "views", pkg: "com.example.bank", created: "app/src/main/kotlin/rconfig/RConfigSetup.kt", dep: "ktor-client-okhttp" },
  { type: "android", pkg: "com.example.notes", created: "app/src/main/java/rconfig/RConfigSetup.java", dep: "ktor-client-okhttp" },
  { type: "ios", pkg: "com.example.myapp", created: "MyApp/MyApp/RConfigSetup.swift", dep: null },
  { type: "desktop", pkg: "com.example.desk", created: "src/main/kotlin/rconfig/RConfigSetup.kt", dep: "ktor-client-cio" },
  { type: "web", pkg: "shop-web", created: "src/rconfig.ts", dep: "@mobilebytelabs/rconfig" },
] as { type: string; dir?: string; di?: string; ui?: string; pkg: string; created: string; dep: string | null }[]

for (const c of CASES) {
  const dir = c.dir ?? c.type
  test(`${dir}: detected, patched to the golden output, and a second run is a no-op`, () => {
    const files = load(join(FIXTURES, dir))
    const d = detectProject(files)
    assert.ok(d, "not detected")
    assert.equal(d.type, c.type)
    if (c.di) assert.equal(d.di, c.di)
    if (c.ui) assert.equal(d.ui, c.ui)
    assert.equal(d.packageName, c.pkg)

    const plan = planIntegration(files, d, { key: "rck_test_FIXTUREKEY", packageName: c.pkg })
    const created = plan.patches.find((p) => p.action === "create")
    assert.equal(created?.path, c.created)
    assert.match(created!.after, /rck_test_FIXTUREKEY/)
    assert.match(created!.after, /welcome_message/)
    if (c.dep) assert.ok(plan.patches.some((p) => p.action === "modify" && p.after.includes(c.dep)), "dependency not added")

    const golden = join(FIXTURES, dir, "expected.patch")
    const text = describePlan(plan)
    if (process.env.UPDATE_GOLDEN || !existsSync(golden)) writeFileSync(golden, text)
    assert.equal(text, readFileSync(golden, "utf8"))

    const after = applyPlan(files, plan)
    const again = planIntegration(after, detectProject(after)!, { key: "rck_test_FIXTUREKEY", packageName: c.pkg })
    assert.deepEqual(again.patches, [], "second run changed something")
  })
}

test("an Android project is not mistaken for web because it has a package.json", () => {
  const files = { ...load(join(FIXTURES, "android")), "package.json": '{"name":"tools"}' }
  assert.equal(detectProject(files)?.type, "android")
})

test("nothing recognisable → null", () => {
  assert.equal(detectProject({ "README.md": "hi" }), null)
})
