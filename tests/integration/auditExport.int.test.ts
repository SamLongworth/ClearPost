/*
  Integration test: exporting an invoice's audit trail, against the LOCAL database, with real signed-in users
  (password plus two-step verification), exactly as the routes do it: through each user's own session.
    - a viewer in the organisation can export it, and the export is recorded and shows up in the next one;
    - another organisation's admin cannot;
    - a budget holder cannot, even one with a request for this very invoice;
    - nobody can without two-step verification.
  Synthetic data only.
*/
import { randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { totp } from "@/e2e/support/totp";
import { pairComments, type ExportEvent } from "@/modules/ap/auditExport";
import { exportCsv, loadAuditExport, loadCommentSources, recordExport } from "@/modules/ap/auditExportData";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey || !anonKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const A = randomUUID();
const B = randomUUID();
const INV = randomUUID();
const run = randomUUID().slice(0, 8);

/** A real user, signed in with a password; with `mfa`, also enrolled and verified (aal2). */
async function user(tenant: string, role: string, mfa = true): Promise<{ id: string; client: SupabaseClient }> {
  const email = `export-${role}-${run}-${randomUUID().slice(0, 4)}@example.test`;
  const password = randomBytes(18).toString("base64url");
  const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `Test ${role}` } });
  if (error || !data.user) throw new Error("Could not create a test user.");
  expect((await service.from("memberships").insert({ user_id: data.user.id, tenant_id: tenant, role })).error).toBeNull();
  const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  expect((await client.auth.signInWithPassword({ email, password })).error).toBeNull();
  if (mfa) {
    const { data: factor, error: eErr } = await client.auth.mfa.enroll({ factorType: "totp", friendlyName: "test" });
    if (eErr || !factor) throw new Error("Could not enrol an authenticator.");
    expect((await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(factor.totp.secret) })).error).toBeNull();
  }
  return { id: data.user.id, client };
}

let viewer: SupabaseClient;
let viewerNoMfa: SupabaseClient;
let otherAdmin: SupabaseClient;
let holder: SupabaseClient;
let adminId: string;

beforeAll(async () => {
  for (const [id, slug] of [[A, "int-export"], [B, "int-export-other"]]) {
    expect((await service.from("tenants").insert({ id, name: slug, slug: `${slug}-${id.slice(0, 8)}` })).error).toBeNull();
    expect((await service.from("module_entitlements").insert({ tenant_id: id, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
  }
  expect(
    (await service.from("invoices").insert({ id: INV, tenant_id: A, source: "upload", status: "needs_review", supplier_name_raw: "Export Test Supplies Ltd", invoice_number: "=EX-1", gross: 120, currency: "GBP" })).error,
  ).toBeNull();
  const admin = await user(A, "admin");
  adminId = admin.id;
  viewer = (await user(A, "viewer")).client;
  viewerNoMfa = (await user(A, "viewer", false)).client;
  otherAdmin = (await user(B, "admin")).client;
  const bh = await user(A, "budget_holder");
  holder = bh.client;
  // Events: one from the system, one hold by the admin (through the real decision function, with its note).
  expect((await service.from("invoice_events").insert({ tenant_id: A, invoice_id: INV, actor_type: "system", event_type: "invoice.received", detail: { summary: "Received by upload" } })).error).toBeNull();
  // Two holds with different notes, then a rejection with a comment: every one of them must be kept in full.
  for (const [fn, args] of [
    ["hold_invoice", { p_invoice: INV, p_note: "Waiting for the supplier, call back Monday" }],
    ["release_hold", { p_invoice: INV }],
    ["hold_invoice", { p_invoice: INV, p_note: "Second hold: the price differs from the quote" }],
    ["release_hold", { p_invoice: INV }],
    ["reject_invoice", { p_invoice: INV, p_comment: "Duplicate of an invoice already paid, ref BP-9" }],
  ] as const) {
    const r = await admin.client.rpc(fn, args);
    expect(r.error, `${fn}: ${r.error?.message}`).toBeNull();
  }
  // The budget holder has a pending request for this invoice, so can_view_invoice() is true for them.
  const { data: dept } = await service.from("departments").insert({ tenant_id: A, name: "Marketing" }).select("id").single();
  expect((await service.from("approval_requests").insert({ tenant_id: A, invoice_id: INV, requested_by: adminId, assignee: bh.id, department_id: dept!.id })).error).toBeNull();
}, 120_000);

describe("audit trail export", () => {
  it("a viewer can export it: header facts, events oldest first, who, the hold note", async () => {
    const data = await loadAuditExport(viewer, INV);
    expect(data).not.toBeNull();
    expect(data!.header).toMatchObject({ supplier: "Export Test Supplies Ltd", invoiceNumber: "=EX-1", amount: "£120.00", status: "Rejected", sample: false });
    expect(data!.header.exportedBy).toBe("Test viewer (viewer)");
    expect(data!.rows.map((r) => r.event)).toEqual(["Received", "Put on hold", "Hold released", "Put on hold", "Hold released", "Rejected"]);
    expect(data!.rows[0].who).toBe("System");
    expect(data!.rows[1].who).toBe("Test admin (admin)");
    // Every note and comment, in full, each on its own event (not only the latest hold).
    expect(data!.rows.map((r) => r.comment)).toEqual([
      "",
      "Waiting for the supplier, call back Monday",
      "",
      "Second hold: the price differs from the quote",
      "",
      "Duplicate of an invoice already paid, ref BP-9",
    ]);
    expect(data!.rows[5]).toMatchObject({ statusBefore: "Processing", statusAfter: "Rejected" });
    expect(data!.fileName).toMatch(/^clearpost-audit-EX-1-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = exportCsv(data!);
    expect(csv).toContain("\"'=EX-1\""); // the invoice number starts with =, so it is neutralised
  });

  it("the invoice screen shows exactly the same comments as the export", async () => {
    const { data: events } = await viewer.from("invoice_events").select("created_at, event_type, actor_id, detail").eq("invoice_id", INV).order("id");
    const screen = pairComments(events as ExportEvent[], await loadCommentSources(viewer, A, INV)).filter((c) => c);
    const exported = (await loadAuditExport(viewer, INV))!.rows.map((r) => r.comment).filter((c) => c);
    expect(screen).toEqual(exported);
    expect(screen).toHaveLength(3);
  });

  it("the export is recorded, and shows up in the next export", async () => {
    const first = await loadAuditExport(viewer, INV);
    await recordExport(viewer, first!, "csv");
    await recordExport(viewer, first!, "print");
    const next = await loadAuditExport(viewer, INV);
    const exported = next!.rows.filter((r) => r.event === "Audit trail exported");
    expect(exported.map((r) => [r.details, r.who])).toEqual([
      ["Audit trail exported as CSV", "Test viewer (viewer)"],
      ["Audit trail opened for printing", "Test viewer (viewer)"],
    ]);
  });

  it("another organisation's admin cannot fetch it, nor record an export of it", async () => {
    expect(await loadAuditExport(otherAdmin, INV)).toBeNull();
    const fake = { tenantId: A, invoiceId: INV } as Parameters<typeof recordExport>[1];
    await expect(recordExport(otherAdmin, fake, "csv")).rejects.toThrow();
  });

  it("a budget holder cannot fetch it, even with a request for this invoice", async () => {
    expect(await loadAuditExport(holder, INV)).toBeNull();
    const fake = { tenantId: A, invoiceId: INV } as Parameters<typeof recordExport>[1];
    await expect(recordExport(holder, fake, "csv")).rejects.toThrow();
  });

  it("nobody can without two-step verification", async () => {
    expect(await loadAuditExport(viewerNoMfa, INV)).toBeNull();
  });
});
