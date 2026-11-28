import { assertEquals } from "jsr:@std/assert@1";
import { resolveSnapshot } from "./resolve.ts";

const table = JSON.parse(await Deno.readTextFile(new URL("../../../contract/resolve-vectors.json", import.meta.url)));

for (const c of table.cases) {
  Deno.test(`resolve: ${c.name}`, () => {
    assertEquals(resolveSnapshot(table.app_id, table.parameters, c.audience), c.expect);
  });
}
