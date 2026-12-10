import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { devToolsEnabled, isDevToolPath } from "@/lib/devTools";
import { contentSecurityPolicy, newNonce } from "@/lib/security/headers";

// Refreshes the Supabase session cookie and sends signed-out visitors to /login.
// Authorisation is not decided here: RLS and the server-side checks do that.
// /api/worker authenticates itself with CRON_SECRET; /api/intake/postmark with HTTP Basic Auth.
// /api/health is for uptime checks and returns no data.
// /auth/accept is an invitation's landing page: opening it changes nothing (Accept is a POST).
// The marketing site is public: /privacy, the lead form endpoint (it validates and rate-limits itself), robots and
// the sitemap. The page itself is served at / for signed-out visitors by a rewrite to MARKETING_HOME_PATH below.
const PUBLIC_PATHS = ["/login", "/forgot", "/auth/accept", "/api/worker", "/api/intake/postmark", "/api/health", "/privacy", "/api/marketing/lead", "/robots.txt", "/sitemap.xml"];
// Internal path of the landing page (app/(marketing)/landing). Never linked: visitors only ever see /.
const MARKETING_HOME_PATH = "/landing";

export async function proxy(request: NextRequest) {
  // Development-only tools (/dev/outbox) do not exist outside development: 404 before anything else runs.
  if (isDevToolPath(request.nextUrl.pathname) && !devToolsEnabled()) {
    return new NextResponse(null, { status: 404 });
  }
  // Pages get a Content Security Policy with a fresh nonce; Next.js reads it from the request headers and puts
  // the nonce on its own scripts (lib/security/headers.ts). API routes return data or files, not pages.
  const isPage = !request.nextUrl.pathname.startsWith("/api/");
  const csp = isPage
    ? contentSecurityPolicy({ nonce: newNonce(), supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, dev: process.env.NODE_ENV === "development" })
    : null;
  const next = () => {
    if (!csp) return NextResponse.next({ request });
    // Copied at each call, so cookies refreshed below are carried too.
    const headers = new Headers(request.headers);
    headers.set("content-security-policy", csp);
    return NextResponse.next({ request: { headers } });
  };
  const withCsp = (res: NextResponse) => {
    if (csp) res.headers.set("Content-Security-Policy", csp);
    return res;
  };
  let response = next();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet) => {
          toSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = next();
          toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

  if (!user && path === "/") {
    // Signed-out visitors see the marketing page at /; the URL does not change. Signed-in users fall through to the app home.
    const url = request.nextUrl.clone();
    url.pathname = MARKETING_HOME_PATH;
    const headers = new Headers(request.headers);
    if (csp) headers.set("content-security-policy", csp);
    return withCsp(NextResponse.rewrite(url, { request: { headers } }));
  }
  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return withCsp(NextResponse.redirect(url));
  }
  if (user && path === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return withCsp(NextResponse.redirect(url));
  }
  return withCsp(response);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|webmanifest)$).*)"],
};
