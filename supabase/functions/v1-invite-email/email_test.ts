import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { buildInviteEmail } from "./email.ts";

Deno.test("one product → named in the subject; link goes to the invitations page", () => {
  const m = buildInviteEmail("a@x.com", "owner@y.com", [{ app: "Shop", role: "editor" }], "https://rconfig.example.com/");
  assertEquals(m.subject, "owner@y.com invited you to “Shop” on rconfig");
  assertStringIncludes(m.text, "https://rconfig.example.com/invitations");
  assertStringIncludes(m.html, "<strong>Shop</strong> — editor");
});

Deno.test("several products are listed in one email", () => {
  const m = buildInviteEmail("a@x.com", "o@y.com", [{ app: "A", role: "viewer" }, { app: "B", role: "editor" }], "https://d");
  assertStringIncludes(m.subject, "2 products");
  assertStringIncludes(m.text, "• A — viewer\n• B — editor");
});

Deno.test("product names are HTML-escaped", () => {
  const m = buildInviteEmail("a@x.com", "o@y.com", [{ app: "<script>x</script>", role: "viewer" }], "https://d");
  assert(!m.html.includes("<script>"));
});
