import type { NextRequest } from "next/server";
import { keyringFromEnv } from "@/lib/crypto/secretBox";
import { createServiceClient } from "@/lib/supabase/service";
import { getShellContext } from "@/lib/tenancy/context";
import { xeroConfigFromEnv } from "@/lib/xero/config";
import { FLOW_COOKIE, FLOW_MAX_AGE_SECONDS, sealFlow } from "@/lib/xero/flowCookie";
import { buildAuthorizeUrl, randomToken } from "@/lib/xero/oauth";
import { redirectTo, sameOrigin } from "@/lib/xero/routeHelpers";

// Starts the OAuth authorisation code flow. Admins only, with a verified second factor
// (getShellContext sends anyone without aal2 to /mfa first).
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return redirectTo(req, "/?xero=forbidden");
  const ctx = await getShellContext();
  if (ctx.role !== "admin") return redirectTo(req, "/?xero=forbidden");

  let config;
  let keyring;
  try {
    config = xeroConfigFromEnv();
    keyring = keyringFromEnv();
  } catch {
    return redirectTo(req, "/?xero=not_configured");
  }

  // Starter tier allows a fixed number of connections per app. Count the others.
  const service = createServiceClient();
  const { count } = await service
    .from("connections")
    .select("id", { count: "exact", head: true })
    .eq("provider", "xero")
    .in("status", ["connected", "needs_reauth"])
    .neq("tenant_id", ctx.tenant.id);
  if ((count ?? 0) >= config.maxConnections) {
    // Our own count, not Xero's: say so in the log, with the numbers only.
    console.warn(`xero connect refused before contacting Xero: ${count} connections for other tenants (connected or needs_reauth), limit XERO_MAX_CONNECTIONS=${config.maxConnections}`);
    return redirectTo(req, "/?xero=limit");
  }

  const state = randomToken(32);
  const codeVerifier = config.usePkce ? randomToken(48) : null;
  const res = redirectTo(req, "/");
  res.headers.set("Location", buildAuthorizeUrl(config, state, codeVerifier));
  res.cookies.set(FLOW_COOKIE, sealFlow({ state, codeVerifier, tenantId: ctx.tenant.id, userId: ctx.user.id, createdAt: Date.now() }, keyring), {
    httpOnly: true,
    secure: req.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/api/xero",
    maxAge: FLOW_MAX_AGE_SECONDS,
  });
  return res;
}
