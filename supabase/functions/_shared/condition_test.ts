import { assertEquals } from "jsr:@std/assert@1";
import { conditionMatches, percentileBucket } from "./condition.ts";

// The same file the SQL side runs (supabase/tests/condition_vectors_test.sql), so the TS and
// SQL evaluators are held to one truth table and cannot drift apart unnoticed.
const table = JSON.parse(
  await Deno.readTextFile(new URL("../../../contract/condition-vectors.json", import.meta.url)),
);

for (const v of table.vectors) {
  Deno.test(`condition: ${v.name}`, () => {
    assertEquals(conditionMatches(v.predicate, v.audience), v.expect);
  });
}

for (const b of table.buckets) {
  Deno.test(`bucket parity: ${b.seed} / ${b.device}`, () => {
    assertEquals(percentileBucket(b.seed, b.device), b.bucket);
  });
}
