import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { devToolsEnabled, isDevToolPath } from "@/lib/devTools";

// Refreshes the Supabase session cookie and sends signed-out visitors to /login.
// Authorisation is not decided here: RLS and the server-side checks do that.
// /api/worker authenticates itself with CRON_SECRET; /api/intake/postmark with HTTP Basic Auth.
// /auth/accept is an invitation's landing page: opening it changes nothing (Accept is a POST).
const PUBLIC_PATHS = ["/login", "/auth/accept", "/api/worker", "/api/intake/postmark"];

export async function proxy(request: NextRequest) {
  // Development-only tools (/dev/outbox) do not exist outside development: 404 before anything else runs.
  if (isDevToolPath(request.nextUrl.pathname) && !devToolsEnabled()) {
    return new NextResponse(null, { status: 404 });
  }
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet) => {
          toSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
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

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  if (user && path === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
