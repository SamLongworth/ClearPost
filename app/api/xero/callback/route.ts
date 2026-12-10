import { after, type NextRequest } from "next/server";
import { recordUserEvent } from "@/lib/audit";
import { keyringFromEnv } from "@/lib/crypto/secretBox";
import { enqueueJob, runWorker } from "@/lib/jobs/queue";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getShellContext } from "@/lib/tenancy/context";
import { xeroConfigFromEnv, type XeroConfig } from "@/lib/xero/config";
import { safeErrorMessage } from "@/lib/xero/connection";
import { FLOW_COOKIE, openFlow } from "@/lib/xero/flowCookie";
import {
  authEventIdFromAccessToken,
  exchangeCode,
  listConnections,
  revokeRefreshToken,
  statesMatch,
  type TokenSet,
} from "@/lib/xero/oauth";
import { redirectTo } from "@/lib/xero/routeHelpers";
import { XeroApi } from "@/lib/xero/api";
import { mustRefuseNonDemo } from "@/lib/xero/demoOnly";
import { supabaseSecretStore } from "@/lib/xero/stores";
import { sealTokens } from "@/lib/xero/tokens";
import { functionEndsAt } from "@/lib/jobs/durations";

export const maxDuration = 300;

async function revokeQuietly(config: XeroConfig, tokens: TokenSet) {
  try {
    await revokeRefreshToken(config, tokens.refreshToken);
  } catch {
    console.error("xero callback: revoking an unused grant failed");
  }
}

export async function GET(req: NextRequest) {
  const startedAt = Date.now();
  const done = (path: string) => {
    const res = redirectTo(req, path);
    res.cookies.set(FLOW_COOKIE, "", { path: "/api/xero", maxAge: 0 });
    return res;
  };

  const params = req.nextUrl.searchParams;
  const keyring = keyringFromEnv();
  const raw = req.cookies.get(FLOW_COOKIE)?.value;
  const flow = raw ? openFlow(raw, keyring) : null;
  if (!flow) return done("/?xero=expired");
  if (!statesMatch(flow.state, params.get("state"))) return done("/?xero=state");
  if (params.get("error")) return done("/?xero=denied");
  const code = params.get("code");
  if (!code) return done("/?xero=failed");

  // The person finishing the flow must be the admin who started it, still with aal2.
  const ctx = await getShellContext();
  if (ctx.user.id !== flow.userId || ctx.tenant.id !== flow.tenantId || ctx.role !== "admin") {
    return done("/?xero=forbidden");
  }

  const config = xeroConfigFromEnv();
  const service = createServiceClient();
  try {
    const tokens = await exchangeCode(config, code, flow.codeVerifier);
    const orgs = (await listConnections(tokens.accessToken, authEventIdFromAccessToken(tokens.accessToken))).filter(
      (c) => c.tenantType === "ORGANISATION",
    );
    if (orgs.length !== 1) {
      await revokeQuietly(config, tokens);
      return done("/?xero=choose_one");
    }
    const org = orgs[0];

    // Outside production (staging, development) only a Xero demo company may be connected: staging holds fake
    // data only, never a real client's organisation. Checked with Xero itself before anything is stored.
    if (await mustRefuseNonDemo(new XeroApi({ xeroTenantId: org.tenantId, getAccessToken: async () => tokens.accessToken }))) {
      await revokeQuietly(config, tokens);
      return done("/?xero=demo_only");
    }

    const { data: existing } = await service
      .from("connections")
      .select("id, external_org_id")
      .eq("tenant_id", ctx.tenant.id)
      .eq("provider", "xero")
      .maybeSingle();
    if (existing?.external_org_id && existing.external_org_id !== org.tenantId) {
      // Reference data and invoices belong to the earlier organisation. Switching is an operator task.
      await revokeQuietly(config, tokens);
      return done("/?xero=different_org");
    }

    const { data: conn, error: upsertError } = await service
      .from("connections")
      .upsert(
        {
          tenant_id: ctx.tenant.id,
          provider: "xero",
          external_org_id: org.tenantId,
          external_org_name: org.tenantName,
          external_connection_id: org.id,
          scopes: tokens.scopes,
          status: "connected",
          connected_by: ctx.user.id,
          last_sync_error: null,
          rate_limited_until: null,
        },
        { onConflict: "tenant_id,provider" },
      )
      .select("id")
      .single();
    if (upsertError || !conn) {
      await revokeQuietly(config, tokens);
      return done(upsertError?.code === "23505" ? "/?xero=org_in_use" : "/?xero=failed");
    }

    await supabaseSecretStore(service).save(conn.id, ctx.tenant.id, sealTokens(tokens, conn.id, ctx.tenant.id, keyring), tokens, null);

    await recordUserEvent(await createClient(), {
      tenantId: ctx.tenant.id,
      type: "xero.connected",
      detail: { summary: `Connected Xero organisation ${org.tenantName ?? ""}`.trim() },
    });

    await enqueueJob(service, {
      tenantId: ctx.tenant.id,
      type: "xero.sync",
      payload: { connectionId: conn.id },
      idempotencyKey: `xero.sync:${conn.id}:connect:${Date.now()}`,
    });
    // Start the first sync straight away rather than waiting for the cron.
    after(() => runWorker(createServiceClient(), { workerId: "after-connect", budgetMs: 240_000, endsAt: functionEndsAt(startedAt, maxDuration) }).then(() => undefined));

    return done("/connections/xero?status=connected");
  } catch (err) {
    console.error(`xero callback failed: ${safeErrorMessage(err)}`);
    return done("/?xero=failed");
  }
}
