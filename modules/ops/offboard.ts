import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { INVOICE_BUCKET } from "@/lib/storage/invoices";
import { activityLine } from "@/modules/ap/activity";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { toCsv } from "@/modules/ap/auditExport";

/*
  Client offboarding (stage G; docs/offboarding.md), as three operator steps run with the service role:
    1. stop:   email intake answers like an unknown address, queued work is cancelled, the Xero connection is
               marked disconnected and a xero.revoke job is queued (the worker, which holds the encryption keys,
               revokes Clearpost's access in Xero itself and then deletes the keys), and offboarded_at starts the
               agreed period. The client's
               people keep read access until the purge, so they can check the export.
    2. export: everything for the client, to a local folder: invoices.csv, audit-trail.csv, and the documents
               still held. Spreadsheet formulas are neutralised. Bank details are never exported.
    3. purge:  after the agreed period, the files are deleted from storage, then operator_purge_tenant deletes
               every row (audit trail included) and logs the purge; people who belonged to no other organisation
               can be deleted too.
*/

export type Tenant = { id: string; slug: string; name: string; offboarded_at: string | null; intake_enabled: boolean };

export async function findTenant(service: SupabaseClient, slug: string): Promise<Tenant> {
  const { data, error } = await service.from("tenants").select("id, slug, name, offboarded_at, intake_enabled").eq("slug", slug).maybeSingle();
  if (error) throw new Error("Could not load the organisation.");
  if (!data) throw new Error(`No organisation has the slug "${slug}".`);
  return data as Tenant;
}

export async function stopTenant(service: SupabaseClient, t: Tenant, operator: string, now: Date = new Date()) {
  const at = now.toISOString();
  const up = await service.from("tenants").update({ intake_enabled: false, offboarded_at: t.offboarded_at ?? at }).eq("id", t.id);
  if (up.error) throw new Error("Could not stop the organisation.");
  // Queued work first, so the revoke jobs queued below are not cancelled with it.
  const { data: cancelled } = await service.from("jobs").update({ status: "dead", last_error: "Cancelled: the organisation is being offboarded.", finished_at: at }).eq("tenant_id", t.id).in("status", ["queued"]).select("id");
  const { data: conns } = await service.from("connections").select("id, status").eq("tenant_id", t.id);
  const connIds = ((conns ?? []) as { id: string }[]).map((c) => c.id);
  if (connIds.length) {
    // Disconnected at once, so nothing uses the keys; the worker revokes in Xero and then deletes them (finding 11).
    const up2 = await service.from("connections").update({ status: "disconnected" }).in("id", connIds);
    if (up2.error) throw new Error("Could not disconnect Xero.");
    for (const id of connIds) await enqueueJob(service, { tenantId: t.id, type: "xero.revoke", payload: { connectionId: id }, idempotencyKey: `xero.revoke:${id}` });
  }
  await recordSystemEvent(service, {
    tenantId: t.id,
    type: "tenant.offboarding_started",
    detail: { summary: `Offboarding started by ${operator}: email intake stopped, Xero disconnected (Clearpost's access in Xero is revoked by the next worker run), queued work cancelled.`, operator },
  });
  return { xeroConnections: connIds.length, jobsCancelled: (cancelled ?? []).length, offboardedAt: t.offboarded_at ?? at };
}

const PAGE = 1000;

async function all<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error) throw new Error("Could not read the organisation's data.");
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}

type InvoiceRow = {
  id: string; invoice_number: string | null; supplier_name_raw: string | null; invoice_date: string | null; due_date: string | null; currency: string | null;
  net: number | null; vat: number | null; gross: number | null; status: string; source: string | null; received_at: string; approved_at: string | null;
  posted_at: string | null; xero_invoice_id: string | null; nominal_suggested: string | null; file_path: string | null; discarded_at: string | null;
};

export async function exportTenant(service: SupabaseClient, t: Tenant, outDir: string) {
  mkdirSync(join(outDir, "documents"), { recursive: true });
  const invoices = await all<InvoiceRow>((a, b) =>
    service.from("invoices").select("id, invoice_number, supplier_name_raw, invoice_date, due_date, currency, net, vat, gross, status, source, received_at, approved_at, posted_at, xero_invoice_id, nominal_suggested, file_path, discarded_at").eq("tenant_id", t.id).order("received_at").range(a, b),
  );
  const events = await all<{ created_at: string; event_type: string; actor_type: string; actor_id: string | null; invoice_id: string | null; detail: { summary?: unknown } | null }>((a, b) =>
    service.from("invoice_events").select("created_at, event_type, actor_type, actor_id, invoice_id, detail").eq("tenant_id", t.id).order("id").range(a, b),
  );
  const { data: names } = await service.rpc("tenant_member_names", { p_tenant: t.id });
  const nameOf = new Map(((names ?? []) as { user_id: string; full_name: string }[]).map((n) => [n.user_id, n.full_name]));
  const numberOf = new Map(invoices.map((i) => [i.id, i.invoice_number ?? ""]));

  writeFileSync(
    join(outDir, "invoices.csv"),
    toCsv([
      ["Clearpost id", "Invoice number", "Supplier", "Invoice date", "Due date", "Currency", "Net", "VAT", "Gross", "Status", "Arrived by", "Received (UTC)", "Approved (UTC)", "Posted (UTC)", "Xero bill id", "Nominal", "Not an invoice (dropped)"],
      ...invoices.map((i) => [i.id, i.invoice_number ?? "", i.supplier_name_raw ?? "", i.invoice_date ?? "", i.due_date ?? "", i.currency ?? "", String(i.net ?? ""), String(i.vat ?? ""), String(i.gross ?? ""), i.status, i.source ?? "", i.received_at, i.approved_at ?? "", i.posted_at ?? "", i.xero_invoice_id ?? "", i.nominal_suggested ?? "", i.discarded_at ? "yes" : ""]),
    ]),
  );
  writeFileSync(
    join(outDir, "audit-trail.csv"),
    toCsv([
      ["Time (UTC)", "Event", "Details", "Who", "Invoice number", "Clearpost invoice id"],
      ...events.map((e) => [new Date(e.created_at).toISOString(), e.event_type, activityLine(e), e.actor_type === "user" && e.actor_id ? (nameOf.get(e.actor_id) ?? "A user") : "Clearpost", e.invoice_id ? (numberOf.get(e.invoice_id) ?? "") : "", e.invoice_id ?? ""]),
    ]),
  );
  let documents = 0;
  for (const i of invoices) {
    if (!i.file_path || i.file_path !== `${t.id}/${i.id}`) continue;
    const { data, error } = await service.storage.from(INVOICE_BUCKET).download(i.file_path);
    if (error || !data) continue;
    const bytes = new Uint8Array(await data.arrayBuffer());
    const ext = bytes[0] === 0x25 ? "pdf" : bytes[0] === 0x89 ? "png" : "jpg";
    const safe = (i.invoice_number ?? "no-number").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60);
    writeFileSync(join(outDir, "documents", `${safe}-${i.id.slice(0, 8)}.${ext}`), bytes);
    documents++;
  }
  writeFileSync(
    join(outDir, "README.txt"),
    `Clearpost export for ${t.name}, made ${new Date().toISOString()}.\r\n\r\ninvoices.csv: every invoice and its details.\r\naudit-trail.csv: everything that happened, who did it and when.\r\ndocuments/: the invoice documents Clearpost still held (others were deleted after posting under the retention setting; Xero keeps a copy attached to each posted bill).\r\nBank details are not included.\r\n`,
  );
  await recordSystemEvent(service, { tenantId: t.id, type: "tenant.exported", detail: { summary: `Data exported for the client: ${invoices.length} invoices, ${events.length} audit lines, ${documents} documents.` } });
  return { invoices: invoices.length, auditLines: events.length, documents };
}

export async function purgeTenant(service: SupabaseClient, t: Tenant, opts: { confirmSlug: string; operator: string; reason: string; minDays: number; deleteUsers: boolean }) {
  // Every condition is checked BEFORE anything is deleted (the database checks them again, but the files are
  // deleted first and cannot be brought back).
  if (opts.confirmSlug !== t.slug) throw new Error("The purge was refused: the slug does not match this organisation.");
  if (!t.offboarded_at) throw new Error("The purge was refused: this organisation has not been offboarded (run the stop step first).");
  if (!Number.isInteger(opts.minDays) || opts.minDays < 0) throw new Error("The purge was refused: say how many days must have passed since offboarding.");
  if (new Date(t.offboarded_at).getTime() > Date.now() - opts.minDays * 86_400_000) {
    throw new Error(`The purge was refused: the agreed period has not passed (offboarded on ${t.offboarded_at.slice(0, 10)}, ${opts.minDays} days required).`);
  }
  if (!opts.operator.trim() || !opts.reason.trim()) throw new Error("The purge was refused: say who is purging and why.");

  // The users to consider deleting afterwards: members of this organisation only.
  const { data: members } = await service.from("memberships").select("user_id").eq("tenant_id", t.id);
  const memberIds = ((members ?? []) as { user_id: string }[]).map((m) => m.user_id);
  // Files first (the database cannot delete them from storage), in pages.
  let files = 0;
  for (;;) {
    const { data, error } = await service.storage.from(INVOICE_BUCKET).list(t.id, { limit: 100 });
    if (error) throw new Error("Could not list the organisation's files.");
    if (!data?.length) break;
    const { error: rmError } = await service.storage.from(INVOICE_BUCKET).remove(data.map((f) => `${t.id}/${f.name}`));
    if (rmError) throw new Error("Could not delete the organisation's files.");
    files += data.length;
  }
  const { data: counts, error } = await service.rpc("operator_purge_tenant", { p_tenant: t.id, p_confirm_slug: opts.confirmSlug, p_operator: opts.operator, p_reason: opts.reason, p_min_days: opts.minDays });
  if (error) throw new Error(`The purge was refused: ${error.message}`);
  let usersDeleted = 0;
  if (opts.deleteUsers) {
    for (const id of memberIds) {
      const { count } = await service.from("memberships").select("user_id", { count: "exact", head: true }).eq("user_id", id);
      if ((count ?? 0) === 0 && !(await service.auth.admin.deleteUser(id)).error) usersDeleted++;
    }
  }
  return { files, usersDeleted, counts: counts as Record<string, number> };
}
