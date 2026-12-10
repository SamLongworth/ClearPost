/*
  Integration test: emails Postmark could not deliver are recorded once for the right client, with an alert, and
  never for an unknown address or a stopped one. LOCAL database; Postmark is a fake (nothing calls Postmark).
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { reconcileDepsFromEnv, reconcileUndelivered, UNDELIVERED_REASON } from "@/lib/inbound/reconcile";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });
const DOMAIN = "in-staging.clearpost-int.co.uk";

describe("emails Postmark could not deliver", () => {
  it("are recorded once, for the client they were addressed to, with the reason and an audit line", async () => {
    const tenant = randomUUID();
    const token = randomUUID().replace(/-/g, "");
    expect((await service.from("tenants").insert({ id: tenant, name: "Undelivered Ltd", slug: `int-undelivered-${tenant.slice(0, 8)}`, inbound_token: token })).error).toBeNull();
    expect((await service.from("module_entitlements").insert({ tenant_id: tenant, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
    const big = `pm-big-${randomUUID()}`;
    const stuck = `pm-stuck-${randomUUID()}`;
    // A delivery that started but never finished (our webhook kept failing).
    expect((await service.from("inbound_messages").insert({ tenant_id: tenant, provider: "postmark", provider_message_id: stuck, status: "receiving" })).error).toBeNull();
    let calls = 0;
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      calls++;
      expect(String(input)).toContain("status=failed");
      expect((init?.headers as Record<string, string>)["X-Postmark-Server-Token"]).toBe("00000000-0000-4000-8000-0000000000fa");
      return new Response(
        JSON.stringify({
          TotalCount: 4,
          InboundMessages: [
            { MessageID: big, OriginalRecipient: `invoices-${token}@${DOMAIN}`, From: "accounts@supplier.example.test", Subject: "Huge invoice (never kept)", Attachments: [{ Name: "scan.pdf" }, { Name: "logo.png" }] },
            { MessageID: stuck, To: `invoices-${token}@${DOMAIN}`, From: "a@b.example.test", Attachments: [] },
            { MessageID: `pm-unknown-${randomUUID()}`, OriginalRecipient: `invoices-${"f".repeat(32)}@${DOMAIN}` },
            { MessageID: `pm-elsewhere-${randomUUID()}`, OriginalRecipient: `invoices-${token}@another.example.test` },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    const deps = { token: "00000000-0000-4000-8000-0000000000fa", domain: DOMAIN, fetchImpl: fake };

    expect(await reconcileUndelivered(service, deps)).toBe(2);
    expect(await reconcileUndelivered(service, deps)).toBe(0); // once only
    expect(calls).toBe(2);
    const { data: rows } = await service.from("inbound_messages").select("provider_message_id, status, reason, attachment_count, from_address").eq("tenant_id", tenant).order("provider_message_id");
    expect(rows).toHaveLength(2);
    for (const r of rows!) expect(r).toMatchObject({ status: "error", reason: UNDELIVERED_REASON });
    expect(rows!.find((r) => r.provider_message_id === big)).toMatchObject({ attachment_count: 2, from_address: "accounts@supplier.example.test" });
    expect(JSON.stringify(rows)).not.toContain("never kept");
    const { count } = await service.from("invoice_events").select("id", { count: "exact", head: true }).eq("tenant_id", tenant).eq("event_type", "email.dropped");
    expect(count).toBe(2);
  });

  it("runs only with Postmark sending, a server token and an inbound domain", () => {
    expect(reconcileDepsFromEnv({})).toBeNull();
    expect(reconcileDepsFromEnv({ EMAIL_TRANSPORT: "outbox", POSTMARK_SERVER_TOKEN: "00000000-0000-4000-8000-0000000000fa", INBOUND_EMAIL_DOMAIN: DOMAIN })).toBeNull();
    expect(reconcileDepsFromEnv({ EMAIL_TRANSPORT: "postmark", POSTMARK_SERVER_TOKEN: "00000000-0000-4000-8000-0000000000fa", INBOUND_EMAIL_DOMAIN: DOMAIN })).toMatchObject({ domain: DOMAIN });
  });
});
