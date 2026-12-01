import { assert } from "jsr:@std/assert@1";
import { corsPreflight } from "./respond.ts";

// A header the SDK sends but CORS does not allow fails the browser's preflight, and the web SDK
// then gets nothing at all — silently. Every header the SDK can send is pinned here.
Deno.test("CORS allows every header the SDK sends", () => {
  const res = corsPreflight();
  const allowed = (res?.headers.get("Access-Control-Allow-Headers") ?? "").split(/,\s*/);
  for (const h of ["x-rc-key", "x-rc-package", "x-rc-platform", "x-rc-app-version", "x-rc-sdk-version", "x-rc-device",
    "x-rc-build", "x-rc-os-version", "x-rc-country", "x-rc-locale", "x-rc-first-open", "x-rc-signals", "x-region"]) {
    assert(allowed.includes(h), `missing ${h}`);
  }
});
