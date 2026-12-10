/*
  Integration test (stage G): the three offboarding steps against the LOCAL database and storage.
*/
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { handleInboundEmail } from "@/lib/inbound/handler";
import { supabaseInboundDeps } from "@/lib/inbound/supabaseDeps";
import { INVOICE_BUCKET, invoicePath } from "@/lib/storage/invoices";
import { exportTenant, findTenant, purgeTenant, stopTenant } from "@/modules/ops/offboard";
import { parseKeyring } from "@/lib/crypto/secretBox";
import { revokeConnection } from "@/lib/xero/connection";
import { supabaseSecretStore } from "@/lib/xero/stores";
import { sealTokens } from "@/lib/xero/tokens";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });
const sample = readFileSync(join(process.cwd(), "tests", "fixtures", "postmark", "inbound-invoice.json"), "utf8");
const ENV = { POSTMARK_INBOUND_USER: "postmark", POSTMARK_INBOUND_PASSWORD: "test-only-password-0123456789", INBOUND_EMAIL_DOMAIN: "inbound.clearpost.example.test" };
const deliver = (token: string) =>
  handleInboundEmail(
    new Request("http://localhost/api/intake/postmark", { method: "POST", headers: { authorization: `Basic ${Buffer.from("postmark:test-only-password-0123456789").toString("base64")}` }, body: sample.replaceAll("{{TOKEN}}", token).replaceAll("{{MESSAGE_ID}}", `off-${randomUUID()}`) }),
    supabaseInboundDeps(service, ENV),
  );

describe("offboarding a client", () => {
  it("stop, export, then purge after the agreed period: nothing of theirs left, nothing of anyone else touched", async () => {
    const id = randomUUID();
    const token = randomUUID().replace(/-/g, "");
    const slug = `int-leaving-${id.slice(0, 8)}`;
    expect((await service.from("tenants").insert({ id, name: "Leaving Test Ltd", slug, inbound_token: token })).error).toBeNull();
    expect((await service.from("module_entitlements").insert({ tenant_id: id, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
    const email = `leaver-${id.slice(0, 8)}@example.test`;
    const { data: u } = await service.auth.admin.createUser({ email, email_confirm: true });
    await service.from("memberships").insert({ user_id: u.user!.id, tenant_id: id, role: "admin" });
    expect((await deliver(token)).status).toBe(200); // an emailed invoice, with its file
    const { data: inv } = await service.from("invoices").select("id, invoice_number").eq("tenant_id", id).single();
    await service.from("invoices").update({ invoice_number: "LV-1001" }).eq("id", inv!.id);
    const conn = randomUUID();
    expect((await service.from("connections").insert({ id: conn, tenant_id: id, provider: "xero", status: "connected", external_org_id: `x-${id}`, external_org_name: "Leaving Demo" })).error).toBeNull();

    // 1. Stop.
    // Xero keys held for the connection (sealed with a test key).
    const keyring = parseKeyring(`1:${Buffer.alloc(32, 5).toString("base64")}`);
    const tokens = { accessToken: "a", refreshToken: "refresh-to-revoke", accessTokenExpiresAt: new Date(Date.now() + 1_800_000).toISOString(), scopes: [] };
    await supabaseSecretStore(service).save(conn, id, sealTokens(tokens, conn, id, keyring), tokens, null);

    const stopped = await stopTenant(service, await findTenant(service, slug), "Test operator");
    expect(stopped.xeroConnections).toBe(1);
    expect((await service.from("connections").select("status").eq("id", conn).single()).data!.status).toBe("disconnected");
    // Finding 11: a revoke job is queued (not cancelled with the rest), and running it revokes in Xero, then deletes the keys.
    const { data: revokeJobs } = await service.from("jobs").select("status, payload").eq("tenant_id", id).eq("type", "xero.revoke");
    expect(revokeJobs).toEqual([{ status: "queued", payload: { connectionId: conn } }]);
    const revoked: string[] = [];
    expect(await revokeConnection(service, conn, { keyring, revoke: async (t) => void revoked.push(t) })).toBe("revoked");
    expect(revoked).toEqual(["refresh-to-revoke"]);
    expect((await service.from("connection_secrets").select("connection_id").eq("connection_id", conn)).data).toEqual([]);
    const { data: trail } = await service.from("invoice_events").select("detail").eq("tenant_id", id).eq("event_type", "xero.access_revoked");
    expect((trail![0].detail as { outcome: string }).outcome).toBe("revoked");
    // Running it again (a retry) finds no keys and still succeeds.
    expect(await revokeConnection(service, conn, { keyring, revoke: async () => {} })).toBe("no_keys");
    const before = (await service.from("invoices").select("id", { count: "exact", head: true }).eq("tenant_id", id)).count;
    expect((await deliver(token)).status).toBe(200); // the same answer as an unknown address...
    expect((await service.from("invoices").select("id", { count: "exact", head: true }).eq("tenant_id", id)).count).toBe(before); // ...and nothing stored

    // 2. Export.
    const dir = mkdtempSync(join(tmpdir(), "clearpost-export-"));
    try {
      const r = await exportTenant(service, await findTenant(service, slug), dir);
      expect(r).toMatchObject({ invoices: 1, documents: 1 });
      expect(readFileSync(join(dir, "invoices.csv"), "utf8")).toContain("LV-1001");
      expect(readFileSync(join(dir, "audit-trail.csv"), "utf8")).toContain("Offboarding started by Test operator");
      expect(readdirSync(join(dir, "documents"))[0]).toMatch(/^LV-1001-[0-9a-f]{8}\.pdf$/);
      expect(existsSync(join(dir, "README.txt"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // 3. Purge: refused before the agreed period, then done.
    const t = await findTenant(service, slug);
    await expect(purgeTenant(service, t, { confirmSlug: slug, operator: "Test operator", reason: "Test", minDays: 30, deleteUsers: true })).rejects.toThrow("agreed period has not passed");
    await expect(purgeTenant(service, t, { confirmSlug: "other-co", operator: "Test operator", reason: "Test", minDays: 0, deleteUsers: true })).rejects.toThrow("slug does not match");
    // A refused purge deletes nothing, files included.
    expect((await service.storage.from(INVOICE_BUCKET).download(invoicePath(id, inv!.id))).error).toBeNull();
    const done = await purgeTenant(service, t, { confirmSlug: slug, operator: "Test operator", reason: "Contract ended (test)", minDays: 0, deleteUsers: true });
    expect(done.files).toBe(1);
    expect(done.usersDeleted).toBe(1);
    expect((await service.from("tenants").select("id").eq("id", id)).data).toEqual([]);
    expect((await service.from("invoice_events").select("id", { count: "exact", head: true }).eq("tenant_id", id)).count).toBe(0);
    expect((await service.storage.from(INVOICE_BUCKET).download(invoicePath(id, inv!.id))).error).not.toBeNull();
    expect((await service.auth.admin.getUserById(u.user!.id)).data.user).toBeNull();
    expect((await service.from("ops_purge_log").select("tenant_slug, reason").eq("tenant_id", id).single()).data).toEqual({ tenant_slug: slug, reason: "Contract ended (test)" });
    expect((await service.from("tenants").select("id", { count: "exact", head: true }).eq("slug", "other-co")).count).toBe(1);
  }, 120_000);
});
