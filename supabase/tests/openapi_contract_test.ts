// docs/api/openapi.yaml vs reality (rconfig-firebase-parity / 11 T1). Fails when the spec and the
// code drift: the SDK contract fixture, every admin op, every device error code, and — with
// RC_CONTRACT_KEY set — live responses from the deployed functions, validated against the schemas.
//   deno test -A supabase/tests/openapi_contract_test.ts
//   RC_CONTRACT_KEY=rck_test_… RC_CONTRACT_PACKAGE=… deno test -A supabase/tests/openapi_contract_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { parse } from "jsr:@std/yaml@1";
import Ajv2020 from "npm:ajv@8.17.1/dist/2020.js";

// The CJS default export types as a namespace under Deno; the class is its `default`.
// deno-lint-ignore no-explicit-any
const Ajv = ((Ajv2020 as any).default ?? Ajv2020) as any;

const root = new URL("../../", import.meta.url);
const spec = parse(await Deno.readTextFile(new URL("docs/api/openapi.yaml", root))) as Record<string, any>;
const ajv = new Ajv({ strict: false, validateFormats: false, allErrors: true });
ajv.addSchema({ ...spec, $id: "spec" });
const schema = (ref: string) => {
  const v = ajv.getSchema(`spec#${ref}`);
  if (!v) throw new Error(`no schema ${ref}`);
  return v;
};
const check = (ref: string, body: unknown) => {
  const v = schema(ref);
  assert(v(body), `${ref}: ${JSON.stringify(v.errors)}`);
};

Deno.test("the SDK's contract fixture is a valid ConfigsResponse", async () => {
  check("/components/schemas/ConfigsResponse", JSON.parse(await Deno.readTextFile(new URL("contract/configs-response.json", root))));
});

Deno.test("every admin op the database answers is in the spec, and nothing else", async () => {
  const sql = await Deno.readTextFile(new URL("supabase/migrations/037_rconfig_api_crud.sql", root));
  const ops = new Set([...sql.matchAll(/WHEN '([a-z_]+)'/g)].map((m) => m[1]));
  const specOps = new Set(spec.components.schemas.AdminRequest.properties.op.enum as string[]);
  assertEquals([...ops].filter((o) => !specOps.has(o)), [], "ops missing from the spec");
  assertEquals([...specOps].filter((o) => !ops.has(o)), [], "spec lists ops the API does not have");
});

Deno.test("every device error code the functions return is documented", async () => {
  const documented = new Set(spec.components.responses.Forbidden.content["application/json"].schema.properties.error.enum);
  const files = ["_shared/identity.ts", "_shared/attestation-gate.ts", "v1-configs/index.ts", "v1-events/index.ts"];
  for (const f of files) {
    const src = await Deno.readTextFile(new URL(`supabase/functions/${f}`, root));
    for (const m of src.matchAll(/(?:code: |return |jsonForbidden\()"([a-z]+_[a-z_]+)"/g)) {
      if (["not_configured", "rate_limited"].includes(m[1])) continue;
      assert(documented.has(m[1]), `${f} returns "${m[1]}", which openapi.yaml does not document`);
    }
  }
});

const key = Deno.env.get("RC_CONTRACT_KEY");
const pkg = Deno.env.get("RC_CONTRACT_PACKAGE") ?? "com.mobilebytesensei.rconfig";
const base = spec.servers[0].url as string;
const device = (extra: Record<string, string> = {}) => ({
  "X-RC-Key": key!, "X-RC-Package": pkg, "X-RC-Platform": "ios", "X-RC-SDK-Version": "5.0.0", "X-RC-App-Version": "1.0.0", ...extra,
});

Deno.test({ name: "LIVE: /v1-configs 200 and 403 match the spec", ignore: !key, fn: async () => {
  const ok = await fetch(`${base}/v1-configs`, { headers: device() });
  assertEquals(ok.status, 200);
  check("/components/schemas/ConfigsResponse", await ok.json());
  const no = await fetch(`${base}/v1-configs`, { headers: device({ "X-RC-Package": "com.not.registered.contract" }) });
  assertEquals(no.status, 403);
  check("/components/responses/Forbidden/content/application~1json/schema", await no.json());
} });

Deno.test({ name: "LIVE: /v1-events 202 matches the spec", ignore: !key, fn: async () => {
  const res = await fetch(`${base}/v1-events`, {
    method: "POST", headers: { ...device(), "content-type": "application/json" },
    body: JSON.stringify({ device_id: "openapi-contract", events: [] }),
  });
  assertEquals(res.status, 202);
  check("/components/schemas/EventsResponse", await res.json());
} });

Deno.test({ name: "LIVE: /v1-admin refuses a publishable key with a documented error", ignore: !key, fn: async () => {
  const res = await fetch(`${base}/v1-admin`, {
    method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ op: "list_apps" }),
  });
  assertEquals(res.status, 401);
  check("/components/responses/Error/content/application~1json/schema", await res.json());
} });
