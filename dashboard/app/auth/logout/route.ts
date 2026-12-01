// Cloudflare Pages via @cloudflare/next-on-pages runs every dynamic route in the Workers
// edge runtime, and the build REFUSES any non-static route that has not opted in. This is
// not a preference — without it the deploy fails listing this file.
export const runtime = "edge"

import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase-server"

/** `?scope=global` signs out every device (revokes all refresh tokens), not just this browser. */
export async function GET(request: Request) {
  const supabase = createClient()
  const global = new URL(request.url).searchParams.get("scope") === "global"
  await supabase.auth.signOut({ scope: global ? "global" : "local" })
  return NextResponse.redirect(new URL("/auth/login", new URL(request.url).origin))
}
