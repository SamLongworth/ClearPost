/*
  Integration test: file retention against the LOCAL database and storage. Files of posted or rejected
  invoices go retention_days after the posting or rejection; nothing awaiting approval or posting, nothing
  with a pending department request, and nothing without a time to count from is ever deleted. Dry run
  changes nothing. Synthetic files only.
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { INVOICE_BUCKET } from "@/lib/storage/invoices";
import { runRetention } from "@/modules/ap/pipeline/retention";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const TENANT = randomUUID();
const LONG = randomUUID(); // a tenant keeping files for 30 days
const NOW = new Date("2026-12-10T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const PDF = new TextEncoder().encode("%PDF-1.7\n% synthetic, retention test\n");
let USER: string;
let DEPT: string;
const ids: Record<string, string> = {};

async function invoice(tenantId: string, key: string, status: string, over: Record<string, unknown> = {}) {
  const id = randomUUID();
  ids[key] = id;
  const path = `${tenantId}/${id}`;
  expect((await service.storage.from(INVOICE_BUCKET).upload(path, PDF, { contentType: "application/pdf" })).error).toBeNull();
  expect((await service.from("invoices").insert({ id, tenant_id: tenantId, source: "upload", status, file_path: path, invoice_number: key, ...over })).error).toBeNull();
  return id;
}
async function rejectedOn(tenantId: string, id: string, when: string) {
  expect((await service.from("invoice_approvals").insert({ tenant_id: tenantId, invoice_id: id, approver_id: USER, decision: "rejected", comment: "x", kind: "ap", created_at: when })).error).toBeNull();
}
async function fileExists(tenantId: string, id: string) {
  const { data } = await service.storage.from(INVOICE_BUCKET).exists(`${tenantId}/${id}`);
  return data === true;
}
async function row(id: string) {
  return (await service.from("invoices").select("file_path, file_deleted_at, status").eq("id", id).single()).data!;
}

beforeAll(async () => {
  const { data: u } = await service.auth.admin.createUser({ email: `ret-${TENANT.slice(0, 8)}@example.test`, email_confirm: true });
  USER = u.user!.id;
  for (const [id, slug] of [[TENANT, "int-retention"], [LONG, "int-retention-long"]]) {
    expect((await service.from("tenants").insert({ id, name: `Retention ${slug}`, slug: `${slug}-${id.slice(0, 8)}` })).error).toBeNull();
    expect((await service.from("module_entitlements").insert({ tenant_id: id, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
  }
  await service.from("tenant_settings").update({ retention_days: 7 }).eq("tenant_id", TENANT);
  await service.from("tenant_settings").update({ retention_days: 30 }).eq("tenant_id", LONG);
  const { data: d } = await service.from("departments").insert({ tenant_id: TENANT, name: "Marketing" }).select("id").single();
  DEPT = d!.id;

  // Never deleted: everything awaiting approval or posting, however old.
  for (const s of ["needs_review", "ready", "flagged", "approved", "posting", "failed"]) await invoice(TENANT, s, s, { posted_at: daysAgo(40) });
  // Posted: long ago (due), recently (not due), long ago with a pending department request (kept).
  await invoice(TENANT, "posted-old", "posted", { posted_at: daysAgo(10) });
  await invoice(TENANT, "posted-new", "posted", { posted_at: daysAgo(3) });
  const pendingId = await invoice(TENANT, "posted-pending", "posted", { posted_at: daysAgo(10) });
  expect((await service.from("approval_requests").insert({ tenant_id: TENANT, invoice_id: pendingId, requested_by: USER, assignee: USER, department_id: DEPT })).error).toBeNull();
  // Rejected: long ago (due), recently (not due), and one with no recorded rejection (kept).
  await rejectedOn(TENANT, await invoice(TENANT, "rejected-old", "rejected"), daysAgo(9));
  await rejectedOn(TENANT, await invoice(TENANT, "rejected-new", "rejected"), daysAgo(2));
  await invoice(TENANT, "rejected-untimed", "rejected");
  // Another tenant keeps files for 30 days.
  await invoice(LONG, "long-posted", "posted", { posted_at: daysAgo(10) });
}, 60_000);

describe("file retention", () => {
  it("dry run: lists exactly what would go, and changes nothing", async () => {
    const r = await runRetention(service, TENANT, { mode: "dry-run", now: NOW });
    expect(r.retentionDays).toBe(7);
    expect(r.due.map((d) => d.invoiceId).sort()).toEqual([ids["posted-old"], ids["rejected-old"]].sort());
    expect(r.kept).toEqual(expect.arrayContaining([
      { invoiceId: ids["posted-pending"], reason: "pending department request" },
      { invoiceId: ids["rejected-untimed"], reason: "no rejection time" },
    ]));
    expect(r.deleted).toBe(0);
    for (const key of Object.keys(ids)) {
      const tenant = key === "long-posted" ? LONG : TENANT;
      expect(await fileExists(tenant, ids[key]), key).toBe(true);
      expect((await row(ids[key])).file_deleted_at, key).toBeNull();
    }
    const { count } = await service.from("invoice_events").select("id", { count: "exact", head: true }).eq("tenant_id", TENANT).eq("event_type", "invoice.file_deleted");
    expect(count).toBe(0);
  });

  it("delete: removes only those files, counted from the posting or rejection, and audits each", async () => {
    const r = await runRetention(service, TENANT, { mode: "delete", now: NOW });
    expect(r.deleted).toBe(2);
    for (const key of ["posted-old", "rejected-old"]) {
      expect(await fileExists(TENANT, ids[key]), key).toBe(false);
      const after = await row(ids[key]);
      expect(after.file_path, key).toBeNull();
      expect(new Date(after.file_deleted_at!).getTime(), key).toBe(NOW.getTime());
    }
    const { data: events } = await service.from("invoice_events").select("invoice_id, actor_type, detail").eq("tenant_id", TENANT).eq("event_type", "invoice.file_deleted");
    expect(events!.map((e) => e.invoice_id).sort()).toEqual([ids["posted-old"], ids["rejected-old"]].sort());
    expect(events!.find((e) => e.invoice_id === ids["posted-old"])).toMatchObject({ actor_type: "system", detail: { summary: "Document deleted: 7 days after it was posted", retention_days: 7, status: "posted" } });
  });

  it("never deletes a file awaiting approval or posting, with a pending request, not yet due, or without a time to count from", async () => {
    for (const key of ["needs_review", "ready", "flagged", "approved", "posting", "failed", "posted-new", "posted-pending", "rejected-new", "rejected-untimed"]) {
      expect(await fileExists(TENANT, ids[key]), key).toBe(true);
      expect((await row(ids[key])).file_path, key).not.toBeNull();
    }
  });

  it("a second run finds nothing more; another tenant's own retention period applies", async () => {
    expect((await runRetention(service, TENANT, { mode: "delete", now: NOW })).deleted).toBe(0);
    const long = await runRetention(service, LONG, { mode: "delete", now: NOW });
    expect(long).toMatchObject({ retentionDays: 30, deleted: 0, due: [] });
    expect(await fileExists(LONG, ids["long-posted"])).toBe(true);
    // 31 days on, it goes.
    const later = await runRetention(service, LONG, { mode: "delete", now: new Date(NOW.getTime() + 21 * 86_400_000) });
    expect(later.deleted).toBe(1);
    expect(await fileExists(LONG, ids["long-posted"])).toBe(false);
  });
});
