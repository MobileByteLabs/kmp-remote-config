import { strict as assert } from "node:assert"
import { test } from "node:test"
import { spawn } from "node:child_process"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"

/**
 * Protocol conformance, driven over REAL stdio against the built server.
 *
 * A server that typechecks but does not speak MCP is a server nobody can use, and no unit test
 * of the operations layer would notice. The credentials below are syntactically valid and
 * point nowhere on purpose: the handshake must not require a reachable database, or the only
 * way to check the wiring would be against production.
 */


/** Start the server with an overridden environment and capture how it exits. */
function startWith(overrides: Record<string, string | undefined>) {
  return new Promise<{ code: number | null; stderr: string }>((resolve) => {
    const child = spawn("node", ["dist/index.js"], {
      env: {
        ...process.env,
        RCONFIG_FUNCTIONS_URL: "https://example.supabase.co/functions/v1",
        RCONFIG_ACCESS_TOKEN: "rcp_" + "a".repeat(40),
        ...overrides,
      } as NodeJS.ProcessEnv,
    })
    let stderr = ""
    child.stderr.on("data", (d) => { stderr += String(d) })
    child.on("close", (code) => resolve({ code, stderr }))
  })
}

async function connect() {
  const transport = new StdioClientTransport({
    command: "node",
    args: ["dist/index.js"],
    env: {
      ...process.env,
      RCONFIG_FUNCTIONS_URL: "https://example.supabase.co/functions/v1",
      // Syntactically valid, points nowhere — same convention as the URL above. The server
      // checks the token's SHAPE at startup and never resolves identity itself, so the
      // handshake needs no network at all.
      RCONFIG_ACCESS_TOKEN: "rcp_" + "a".repeat(40),
    },
  })
  const client = new Client({ name: "protocol-test", version: "0" })
  await client.connect(transport)
  return client
}

test("the server completes an MCP handshake and lists its tools", async () => {
  const client = await connect()
  try {
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name).sort()
    assert.deepEqual(names, [
      "add_override", "create_condition", "create_config", "create_parameter", "delete_condition",
      "delete_override", "delete_parameter", "detect_project", "explain_parameter", "export_template",
      "get_published_snapshot", "import_firebase_template", "import_template", "integrate_project",
      "issue_key", "list_apps", "list_conditions", "list_configs", "list_keys", "list_parameters",
      "list_versions", "onboard_app", "preview_for_device", "publish", "revoke_key", "rollback",
      "update_condition", "update_config", "update_override", "update_parameter", "verify_integration",
    ])
  } finally {
    await client.close()
  }
})

test("every tool carries a description a model can choose from", async () => {
  const client = await connect()
  try {
    const { tools } = await client.listTools()
    // A bare name is not enough for a model to decide WHEN to call something. Anything under
    // ~40 characters is a label, not an explanation.
    const thin = tools.filter((t) => (t.description ?? "").length < 40).map((t) => t.name)
    assert.deepEqual(thin, [], `these tools need a fuller description: ${thin.join(", ")}`)
  } finally {
    await client.close()
  }
})

test("publish is its own tool, separate from every write", async () => {
  // The Phase 02 safety gate only means something if staging and shipping are distinct calls.
  // A combined "set_and_publish" would let an agent reach devices in one step.
  const client = await connect()
  try {
    const { tools } = await client.listTools()
    assert.ok(tools.some((t) => t.name === "publish"))
    // get_published_snapshot READS what is published; it is the only other name containing the word.
    assert.equal(tools.filter((t) => /publish/.test(t.name) && t.name !== "get_published_snapshot").length, 1)
    for (const t of tools) {
      if (t.name === "publish" || t.name === "get_published_snapshot") continue
      assert.doesNotMatch(t.name, /publish/, `${t.name} must not also publish`)
    }
  } finally {
    await client.close()
  }
})

test("onboard_app asks for the KMP-shared application id", async () => {
  const client = await connect()
  try {
    const { tools } = await client.listTools()
    const onboard = tools.find((t) => t.name === "onboard_app")!
    const props = Object.keys((onboard.inputSchema as { properties?: object }).properties ?? {})
    for (const required of ["display_name", "bundle_id", "platforms"]) {
      assert.ok(props.includes(required), `onboard_app is missing ${required}`)
    }
    // The description has to teach the KMP convention, or a model will invent per-platform ids.
    assert.match(onboard.description ?? "", /Kotlin Multiplatform/i)
  } finally {
    await client.close()
  }
})

test("the server refuses to start without an access token", async () => {
  // Identity now comes from the token rather than an RCONFIG_OWNER_ID env var. Starting
  // without one would mean a server with no idea who it is acting as.
  const { code, stderr } = await startWith({ RCONFIG_ACCESS_TOKEN: undefined })
  assert.equal(code, 2)
  assert.match(stderr, /RCONFIG_ACCESS_TOKEN/)
})

test("a publishable key offered as the access token is diagnosed at startup", async () => {
  // The likeliest mistake, and the one that is otherwise baffling: rck_ is the PUBLIC per-app
  // key that belongs in source code. Saying so at startup beats a generic auth failure on the
  // first tool call.
  const { code, stderr } = await startWith({ RCONFIG_ACCESS_TOKEN: "rck_live_" + "b".repeat(32) })
  assert.equal(code, 2)
  assert.match(stderr, /publishable key/i)
  assert.match(stderr, /rcp_/)
})

test("with only a publishable key the server offers the integration tools and nothing that can write", async () => {
  const transport = new StdioClientTransport({
    command: "node",
    args: ["dist/index.js"],
    env: { ...process.env, RCONFIG_FUNCTIONS_URL: "https://example.supabase.co/functions/v1", RCONFIG_ACCESS_TOKEN: "", RCONFIG_KEY: "rck_test_" + "b".repeat(32) },
  })
  const client = new Client({ name: "protocol-test", version: "0" })
  await client.connect(transport)
  const names = (await client.listTools()).tools.map((t) => t.name).sort()
  assert.deepEqual(names, ["detect_project", "integrate_project", "verify_integration"])
  await client.close()
})
