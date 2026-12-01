import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"
import { LAST_APP_COOKIE, appIdFromPath } from "@/lib/landing"

/**
 * Session refresh ONLY.
 *
 * PayCraft's middleware also carries API_HOSTS / MCP_HOSTS rewrites and an edge rate
 * limiter. Those solve PayCraft's problems — a separate api.* hostname and an MCP
 * endpoint — neither of which exists here, and copying them would ship dead hostname
 * branches. Rate limiting for this product lives in the Edge Functions against a shared
 * Postgres bucket (migration 008), not at this layer.
 */
export async function middleware(request: NextRequest) {
  // The docs are a static docsify site in public/docs (built from docs/site). `/docs` serves its index
  // (Next strips a trailing slash first, so `/docs/` arrives here as `/docs`; docsify's basePath is
  // absolute, so no slash is needed). `/docs/<page>` links from before docsify go to the same page.
  const path = request.nextUrl.pathname
  if (path === "/docs") return NextResponse.rewrite(new URL("/docs/index.html", request.url))
  const legacy = path.match(/^\/docs\/([a-z0-9-]+)$/)
  if (legacy) return NextResponse.redirect(new URL(`/docs#/${legacy[1]}`, request.url), 308)

  // A server component cannot read its own pathname, and the app layout needs it to highlight
  // the current sidebar entry. Stamping it here is the supported way to get it there.
  request.headers.set("x-pathname", request.nextUrl.pathname)
  let response = NextResponse.next({ request: { headers: request.headers } })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options?: Record<string, unknown> }>) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          )
        },
      },
    },
  )

  // Refreshes the access token and writes new cookies when it has expired. Without this
  // every page eventually renders as signed-out mid-session.
  await supabase.auth.getUser()

  // Remembers the last product opened so `/` can land on it. Only a hint: `/` re-checks
  // membership through RLS, and every other page keeps the app in the URL.
  const appId = appIdFromPath(request.nextUrl.pathname)
  if (appId && request.cookies.get(LAST_APP_COOKIE)?.value !== appId) {
    response.cookies.set(LAST_APP_COOKIE, appId, {
      httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", path: "/", maxAge: 180 * 86400,
    })
  }

  return response
}

export const config = {
  // Static docs files (/docs/*.md, *.html, …) and llms*.txt skip the session refresh entirely.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|llms|openapi\\.yaml|docs/.+\\.|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
}
