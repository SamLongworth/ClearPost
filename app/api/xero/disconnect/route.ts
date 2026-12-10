import type { NextRequest } from "next/server";
import { recordUserEvent } from "@/lib/audit";
import { keyringFromEnv } from "@/lib/crypto/secretBox";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getShellContext } from "@/lib/tenancy/context";
import { xeroConfigFromEnv } from "@/lib/xero/config";
import { safeErrorMessage } from "@/lib/xero/connection";
import { revokeRefreshToken } from "@/lib/xero/oauth";
import { redirectTo, sameOrigin } from "@/lib/xero/routeHelpers";
import { supabaseSecretStore } from "@/lib/xero/stores";
import { openTokens } from "@/lib/xero/tokens";

// Revokes Clearpost's access in Xero, deletes the stored tokens and marks the connection
// disconnected. Synced reference data is kept (it belongs to the tenant's history).
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return redirectTo(req, "/connections/xero?status=forbidden");
  const ctx = await getShellContext();
  if (ctx.role !== "admin") return redirectTo(req, "/connections/xero?status=forbidden");

  const service = createServiceClient();
  const { data: conn } = await service
    .from("connections")
    .select("id, external_org_name")
    .eq("tenant_id", ctx.tenant.id)
    .eq("provider", "xero")
    .maybeSingle();
  if (!conn) return redirectTo(req, "/connections/xero");

  const stored = await supabaseSecretStore(service).load(conn.id);
  if (stored) {
    try {
      const tokens = openTokens(stored, conn.id, ctx.tenant.id, keyringFromEnv());
      await revokeRefreshToken(xeroConfigFromEnv(), tokens.refreshToken);
    } catch (err) {
      // Still disconnect locally. The connection can also be removed in Xero's developer portal.
      console.error(`xero revoke failed: ${safeErrorMessage(err)}`);
    }
  }

  await service.from("connection_secrets").delete().eq("connection_id", conn.id);
  await service
    .from("connections")
    .update({ status: "disconnected", rate_limited_until: null, last_sync_error: null })
    .eq("id", conn.id);
  await recordUserEvent(await createClient(), {
    tenantId: ctx.tenant.id,
    type: "xero.disconnected",
    detail: { summary: `Disconnected Xero organisation ${conn.external_org_name ?? ""}`.trim() },
  });

  return redirectTo(req, "/connections/xero?status=disconnected");
}
