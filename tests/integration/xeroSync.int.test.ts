/*
  Integration test: the real sync, token and job code against the LOCAL Supabase database,
  with only Xero's HTTP endpoints mocked. Run with `npm run test:int` (it reads the local
  stack's URL and service key from `supabase status`, never from .env files).
  Uses the seeded "Other Co Ltd" tenant and cleans up what it can (the audit log is append-only).
*/
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const TENANT = "00000000-0000-4000-8000-000000000002";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
process.env.ENCRYPTION_KEYS = `1:${randomBytes(32).toString("base64")}`;
process.env.ENCRYPTION_KEY_CURRENT = "1";
process.env.XERO_CLIENT_ID = "test-client";
process.env.XERO_CLIENT_SECRET = "test-secret";
process.env.XERO_REDIRECT_URI = "http://localhost:3000/api/xero/callback";

if (!url?.startsWith("http://127.0.0.1") || !serviceKey) {
  throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
}

const service = createClient(url, serviceKey, { auth: { persistSession: false } });
const realFetch = globalThis.fetch;
let xeroHandler: (u: URL, init?: RequestInit) => Response = () => new Response(null, { status: 500 });
let connectionId = "";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-minlimit-remaining": "50", ...headers } });

const contacts = [
  { ContactID: "int-c1", Name: "Northgate Couriers", ContactStatus: "ACTIVE", IsSupplier: true, IsCustomer: false, PurchasesDefaultAccountCode: "7400", AccountsPayableTaxType: "INPUT2" },
  { ContactID: "int-c2", Name: "Quayside \"Print\", Ltd", ContactStatus: "ARCHIVED", IsSupplier: true, IsCustomer: false },
];
const fullXero = (u: URL) => {
  const p = u.pathname.split("/").pop();
  if (p === "Accounts") return json({ Accounts: [{ AccountID: "int-a1", Code: "7400", Name: "Postage", Type: "OVERHEADS", Status: "ACTIVE", TaxType: "INPUT2" }] });
  if (p === "Contacts") return json({ Contacts: contacts });
  if (p === "TaxRates") return json({ TaxRates: [{ Name: "20% (VAT on Expenses)", TaxType: "INPUT2", EffectiveRate: 20, Status: "ACTIVE", CanApplyToExpenses: true }] });
  if (p === "TrackingCategories")
    return json({ TrackingCategories: [{ TrackingCategoryID: "int-t1", Name: "Cost centre", Status: "ACTIVE", Options: [{ TrackingOptionID: "int-o1", Name: "Logistics", Status: "ACTIVE" }] }] });
  return new Response(null, { status: 404 });
};

beforeAll(async () => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (u.hostname.endsWith("xero.com")) return xeroHandler(u, init);
    return realFetch(input, init);
  });

  await service.from("connections").delete().eq("tenant_id", TENANT).eq("provider", "xero");
  const { data, error } = await service
    .from("connections")
    .insert({ tenant_id: TENANT, provider: "xero", external_org_id: "int-org", external_org_name: "Other Co (demo)", status: "connected" })
    .select("id")
    .single();
  if (error) throw error;
  connectionId = data.id;

  const { supabaseSecretStore } = await import("@/lib/xero/stores");
  const { sealTokens } = await import("@/lib/xero/tokens");
  const { keyringFromEnv } = await import("@/lib/crypto/secretBox");
  const tokens = { accessToken: "at-1", refreshToken: "rt-1", accessTokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(), scopes: [] };
  await supabaseSecretStore(service).save(connectionId, TENANT, sealTokens(tokens, connectionId, TENANT, keyringFromEnv()), tokens, null);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  for (const t of ["suppliers", "nominal_accounts", "tax_rates", "tracking_options", "jobs"]) {
    await service.from(t).delete().eq("tenant_id", TENANT);
  }
  await service.from("connections").delete().eq("id", connectionId);
});

describe("Xero sync against the local database", () => {
  it("stores tokens encrypted, never in plain text", async () => {
    const { data } = await service.from("connection_secrets").select("encrypted_tokens, key_version").eq("connection_id", connectionId).single();
    expect(data!.key_version).toBe(1);
    expect(data!.encrypted_tokens).not.toContain("rt-1");
    expect(data!.encrypted_tokens).not.toContain("at-1");
  });

  it("runs a first sync and writes reference data, cursors and an audit event", async () => {
    xeroHandler = fullXero;
    const { runXeroSync } = await import("@/lib/xero/connection");
    await runXeroSync(service, connectionId);

    const { data: s } = await service.from("suppliers").select("name, active, default_nominal").eq("tenant_id", TENANT).not("xero_contact_id", "like", "e2e-%").order("name"); // the end-to-end tests add their own supplier to this tenant
    expect(s).toEqual([
      { name: "Northgate Couriers", active: true, default_nominal: "7400" },
      { name: 'Quayside "Print", Ltd', active: false, default_nominal: null },
    ]);
    const { count: accounts } = await service.from("nominal_accounts").select("id", { count: "exact", head: true }).eq("tenant_id", TENANT);
    expect(accounts).toBe(1);
    const { data: conn } = await service.from("connections").select("last_synced_at, last_full_sync_at, sync_cursors, last_sync_error").eq("id", connectionId).single();
    expect(conn!.last_synced_at).not.toBeNull();
    expect(conn!.last_full_sync_at).not.toBeNull();
    expect(conn!.sync_cursors.accounts).toBeDefined();
    expect(conn!.last_sync_error).toBeNull();
    const { data: ev } = await service
      .from("invoice_events")
      .select("event_type, detail")
      .eq("tenant_id", TENANT)
      .eq("event_type", "xero.sync_completed")
      .order("created_at", { ascending: false })
      .limit(1);
    expect(ev![0].detail.summary).toContain("2 contacts");
  });

  it("sends If-Modified-Since next time and retires tax rates that disappeared", async () => {
    const seen: Record<string, string | undefined> = {};
    xeroHandler = (u, init) => {
      const p = u.pathname.split("/").pop()!;
      seen[p] = (init?.headers as Record<string, string>)["If-Modified-Since"];
      if (p === "Accounts" || p === "Contacts") return new Response(null, { status: 304 });
      if (p === "TaxRates") return json({ TaxRates: [] });
      return fullXero(u);
    };
    const { runXeroSync } = await import("@/lib/xero/connection");
    await runXeroSync(service, connectionId);
    expect(seen.Accounts).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    expect(seen.Contacts).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const { data: tr } = await service.from("tax_rates").select("status").eq("tenant_id", TENANT);
    expect(tr).toEqual([{ status: "DELETED" }]);
  });

  it("requeues a job on 429 using Retry-After and pauses the connection", async () => {
    xeroHandler = () => new Response(null, { status: 429, headers: { "retry-after": "120", "x-rate-limit-problem": "minute" } });
    const { enqueueJob, runWorker } = await import("@/lib/jobs/queue");
    await enqueueJob(service, { tenantId: TENANT, type: "xero.sync", payload: { connectionId }, idempotencyKey: "int-429" });
    const before = Date.now();
    await runWorker(service, { workerId: "int", budgetMs: 10_000 });
    const { data: job } = await service.from("jobs").select("status, attempts, run_after, last_error").eq("idempotency_key", "int-429").single();
    expect(job!.status).toBe("queued");
    expect(job!.attempts).toBe(0);
    expect(new Date(job!.run_after).getTime()).toBeGreaterThanOrEqual(before + 115_000);
    expect(job!.last_error).toContain("rate limit");
    const { data: conn } = await service.from("connections").select("rate_limited_until").eq("id", connectionId).single();
    expect(new Date(conn!.rate_limited_until).getTime()).toBeGreaterThan(before + 100_000);
    await service.from("connections").update({ rate_limited_until: null }).eq("id", connectionId);
  });

  it("marks the connection needs_reauth when the refresh token is rejected", async () => {
    const { supabaseSecretStore } = await import("@/lib/xero/stores");
    const { sealTokens } = await import("@/lib/xero/tokens");
    const { keyringFromEnv } = await import("@/lib/crypto/secretBox");
    const store = supabaseSecretStore(service);
    const expired = { accessToken: "at-old", refreshToken: "rt-old", accessTokenExpiresAt: new Date(Date.now() - 60_000).toISOString(), scopes: [] };
    await store.save(connectionId, TENANT, sealTokens(expired, connectionId, TENANT, keyringFromEnv()), expired, null);

    xeroHandler = (u) => (u.hostname === "identity.xero.com" ? json({ error: "invalid_grant" }, 400) : fullXero(u));
    const { runXeroSync } = await import("@/lib/xero/connection");
    const { ReauthRequiredError } = await import("@/lib/xero/errors");
    await expect(runXeroSync(service, connectionId)).rejects.toBeInstanceOf(ReauthRequiredError);
    const { data: conn } = await service.from("connections").select("status, last_sync_error").eq("id", connectionId).single();
    expect(conn!.status).toBe("needs_reauth");
    expect(conn!.last_sync_error).toContain("reconnect");
  });
});
