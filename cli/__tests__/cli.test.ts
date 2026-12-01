import { strict as assert } from "node:assert"
import { test } from "node:test"
import { run, type Deps } from "../src/cli.ts"
import type { ApiClient } from "../../mcp/src/operations.ts"

const APP = "8afa967b-2e33-4774-89d1-46468d55c7d4"

/** A stub control plane: records calls, answers per op. */
function harness(answers: Record<string, unknown> = {}, files: Record<string, string> = {}) {
  const calls: { op: string; args: Record<string, unknown> }[] = []
  const out: string[] = [], err: string[] = []
  const written: Record<string, string> = {}
  const client: ApiClient = {
    async call(op, args) {
      calls.push({ op, args })
      const a = answers[op]
      if (a && typeof a === "object" && "error" in (a as object)) return a as { error: string }
      return { data: a ?? { ok: true } }
    },
  }
  const deps: Deps = {
    client: () => client,
    token: () => "rcp_" + "a".repeat(40),
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    readFile: (p) => { if (!(p in files)) throw new Error(`ENOENT ${p}`); return files[p] },
    writeFile: (p, s) => { written[p] = s },
  }
  return { deps, calls, out, err, written }
}

const apps = [{ id: APP, slug: "rconfig-sample", display_name: "rconfig Sample" }]

test("no command, or an unknown one, is a usage error (exit 2)", async () => {
  const h = harness()
  assert.equal(await run([], h.deps), 2)
  assert.equal(await run(["frobnicate"], h.deps), 2)
  assert.match(h.err.join("\n"), /Usage: rconfig/)
})

test("--app accepts a slug and resolves it to the id", async () => {
  const h = harness({ list_apps: apps, list_parameters: [{ id: "p1", key: "theme", type: "string", default_value: "dark", override_count: 0 }] })
  assert.equal(await run(["params", "list", "--app", "rconfig-sample", "--env", "dev"], h.deps), 0)
  assert.deepEqual(h.calls.at(-1), { op: "list_parameters", args: { app_id: APP, target_environment: "dev" } })
  assert.match(h.out.join("\n"), /theme/)
})

test("an API refusal is exit 1 with the server's message", async () => {
  const h = harness({ list_apps: apps, publish: { error: "this access token needs the 'publish' permission" } })
  assert.equal(await run(["publish", "--app", APP], h.deps), 1)
  assert.match(h.err.join("\n"), /needs the 'publish' permission/)
})

test("params set creates, or updates when the key exists, with a typed value", async () => {
  const h = harness({ list_apps: apps, list_parameters: [{ id: "p1", key: "limit" }] })
  assert.equal(await run(["params", "set", "--app", APP, "limit", "7", "--type", "number"], h.deps), 0)
  assert.deepEqual(h.calls.at(-1), { op: "update_parameter", args: { parameter_id: "p1", default_value: 7, type: "number" } })
  assert.equal(await run(["params", "set", "--app", APP, "dark_mode", "true", "--type", "boolean"], h.deps), 0)
  assert.deepEqual(h.calls.at(-1), {
    op: "create_parameter", args: { app_id: APP, key: "dark_mode", type: "boolean", default_value: true },
  })
})

test("a value that does not fit the type is a usage error before any write", async () => {
  const h = harness({ list_apps: apps, list_parameters: [] })
  assert.equal(await run(["params", "set", "--app", APP, "limit", "lots", "--type", "number"], h.deps), 2)
  assert.ok(!h.calls.some((c) => c.op.startsWith("create")))
})

test("import --firebase --dry-run converts, reports skips, and asks the server to write nothing", async () => {
  const fb = JSON.stringify({
    conditions: [{ name: "w", expression: "app.userProperty['x'] > 1" }],
    parameters: { flag: { defaultValue: { value: "true" }, valueType: "BOOLEAN" } },
  })
  const h = harness({ list_apps: apps, import_template: { create: 1, update: 0, delete: 0, dry_run: true } }, { "fb.json": fb })
  assert.equal(await run(["import", "fb.json", "--firebase", "--dry-run", "--app", APP], h.deps), 0)
  const imp = h.calls.find((c) => c.op === "import_template")!
  assert.equal(imp.args.dry_run, true)
  assert.equal(imp.args.mode, "merge")
  const text = h.out.join("\n")
  assert.match(text, /dry run/i)
  assert.match(text, /create 1/)
  assert.match(text, /skipped condition w/)
})

test("export writes the template to -o, or prints it", async () => {
  const tpl = { schema: "rconfig-template/1", parameters: [], conditions: [], configs: [] }
  const h = harness({ list_apps: apps, export_template: tpl })
  assert.equal(await run(["export", "--app", APP, "-o", "t.json"], h.deps), 0)
  assert.deepEqual(JSON.parse(h.written["t.json"]), tpl)
})

test("an rck_ publishable key is refused with the same message v1-admin gives", async () => {
  const h = harness()
  h.deps.token = () => "rck_live_abc"
  assert.equal(await run(["apps", "list"], h.deps), 2)
  assert.match(h.err.join("\n"), /publishable key/)
})

test("rollback takes a version number", async () => {
  const h = harness({ list_apps: apps, rollback: { version: 9 } })
  assert.equal(await run(["rollback", "4", "--app", APP], h.deps), 0)
  assert.deepEqual(h.calls.at(-1), { op: "rollback", args: { app_id: APP, version: 4 } })
  assert.equal(await run(["rollback", "x", "--app", APP], h.deps), 2)
})

test("init with a key wires the project in place, and a second run changes nothing", async () => {
  const { cpSync, mkdtempSync, readFileSync, existsSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  const dir = mkdtempSync(join(tmpdir(), "rconfig-init-"))
  cpSync(new URL("../test/fixtures/web", import.meta.url).pathname, dir, { recursive: true })
  const out: string[] = []
  const deps = { client: () => { throw new Error("no network in init --key") }, token: () => undefined,
    out: (s: string) => out.push(s), err: (s: string) => out.push(s), readFile: () => "", writeFile: () => {}, cwd: () => dir }
  assert.equal(await run(["init", "--key", "rck_test_CLIKEY"], deps as never), 0)
  assert.ok(existsSync(join(dir, "src/rconfig.ts")))
  assert.match(readFileSync(join(dir, "package.json"), "utf8"), /@mobilebytelabs\/rconfig/)
  out.length = 0
  assert.equal(await run(["init", "--key", "rck_test_CLIKEY"], deps as never), 0)
  assert.match(out.join("\n"), /Already integrated/)
})

test("init without a key or token is a usage error", async () => {
  const errs: string[] = []
  const deps = { client: () => ({}), token: () => undefined, out: () => {}, err: (s: string) => errs.push(s),
    readFile: () => "", writeFile: () => {}, cwd: () => new URL("../test/fixtures/android", import.meta.url).pathname }
  assert.equal(await run(["init", "--dry-run"], deps as never), 2)
  assert.match(errs.join(""), /publishable key|access token/)
})

test("--server-only / --no-server-only set the backend-only flag; omitting it leaves it alone", async () => {
  const h = harness({ list_apps: apps, list_parameters: [{ id: "p1", key: "llm_prompt" }] })
  assert.equal(await run(["params", "set", "--app", APP, "partner_id", "p-1", "--server-only"], h.deps), 0)
  assert.deepEqual(h.calls.at(-1), {
    op: "create_parameter", args: { app_id: APP, key: "partner_id", type: "string", default_value: "p-1", server_only: true },
  })
  assert.equal(await run(["params", "set", "--app", APP, "llm_prompt", "terse", "--no-server-only"], h.deps), 0)
  assert.deepEqual(h.calls.at(-1), { op: "update_parameter", args: { parameter_id: "p1", default_value: "terse", server_only: false } })
  assert.equal(await run(["params", "set", "--app", APP, "llm_prompt", "terse"], h.deps), 0)
  assert.ok(!("server_only" in (h.calls.at(-1)!.args as object)))
})

test("--help prints usage and exits 0; no command at all is a usage error", async () => {
  const h = harness({})
  assert.equal(await run(["--help"], h.deps), 0)
  assert.equal(await run([], h.deps), 2)
})
