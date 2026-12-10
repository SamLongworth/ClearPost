/*
  Integration test: the demo organisation seed (stage E) against the LOCAL database. Fixture mode: no AI call.
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { seedDemo } from "@/modules/demo/seed";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

describe("the demo organisation", () => {
  it("is sample data, with an admin, reference data and invoices in every state, and never a Xero connection", async () => {
    // Its own throwaway admin: never a shared test user, whose default organisation would change.
    const adminEmail = `demo-admin-${randomUUID().slice(0, 8)}@example.test`;
    expect((await service.auth.admin.createUser({ email: adminEmail, email_confirm: true })).error).toBeNull();
    const slug = `demo-int-${randomUUID().slice(0, 8)}`;
    const r = await seedDemo(service, { adminEmail, slug, name: "Demo Int Ltd (sample data)" });
    const { data: t } = await service.from("tenants").select("is_sample, name").eq("id", r.tenantId).single();
    expect(t).toEqual({ is_sample: true, name: "Demo Int Ltd (sample data)" });
    expect(r.invoices).toBeGreaterThanOrEqual(10);
    for (const s of ["ready", "posted", "needs_review", "flagged"]) expect(r.byStatus[s] ?? 0, s).toBeGreaterThan(0);
    expect((await service.from("memberships").select("role").eq("tenant_id", r.tenantId)).data).toEqual([{ role: "admin" }]);
    expect((await service.from("connections").select("id", { count: "exact", head: true }).eq("tenant_id", r.tenantId)).count).toBe(0);
    expect((await service.from("invoice_bank_details").select("invoice_id", { count: "exact", head: true }).eq("tenant_id", r.tenantId)).count).toBe(0);
    expect((await service.from("ai_calls").select("cost_pence").eq("tenant_id", r.tenantId)).data?.every((c) => Number(c.cost_pence) === 0)).toBe(true);
    await expect(seedDemo(service, { adminEmail, slug, name: "Again" })).rejects.toThrow("already exists");
    await expect(seedDemo(service, { adminEmail: "nobody@example.test", slug: `demo-int-${randomUUID().slice(0, 8)}`, name: "X" })).rejects.toThrow("No user has the email");
  }, 120_000);
});
