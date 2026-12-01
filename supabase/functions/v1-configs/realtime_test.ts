import { assertEquals } from "jsr:@std/assert@1";
import { realtimeBlock } from "./realtime.ts";

const env = { url: "https://x.supabase.co", apikey: "anon" };

Deno.test("advertised when the SDK and realtime are both on (or unset)", () => {
  const want = { url: "wss://x.supabase.co/realtime/v1/websocket", apikey: "anon", topic: "rc:abc:prod" };
  assertEquals(realtimeBlock({ enabled: true, realtime_enabled: true }, "abc", "prod", env), want);
  assertEquals(realtimeBlock(undefined, "abc", "prod", env), want);
});

Deno.test("absent under the kill switch, with realtime off, or without config", () => {
  assertEquals(realtimeBlock({ enabled: false, realtime_enabled: true }, "abc", "prod", env), undefined);
  assertEquals(realtimeBlock({ enabled: true, realtime_enabled: false }, "abc", "prod", env), undefined);
  assertEquals(realtimeBlock(undefined, null, "prod", env), undefined);
  assertEquals(realtimeBlock(undefined, "abc", "prod", { url: undefined, apikey: "anon" }), undefined);
});
