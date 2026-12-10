import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateAll } from "../../evals/generator/generate";
import world from "../../evals/world.json";
import { createFixtureCodingProvider } from "@/lib/ai/coding";
import { createFixtureProvider, loadFixtureIndex } from "@/lib/ai/fixture";
import { RunSpendGuard } from "@/lib/ai/spend";
import { parseKeyring } from "@/lib/crypto/secretBox";
import { recordSystemEvent } from "@/lib/audit";
import { INVOICE_BUCKET, invoicePath } from "@/lib/storage/invoices";
import { runCheck } from "@/modules/ap/pipeline/check";
import { runExtract } from "@/modules/ap/pipeline/extract";
import { runIntake } from "@/modules/ap/pipeline/intake";

/*
  A sample organisation for sales demos (stage E). Everything in it is synthetic: the suppliers, chart of
  accounts and tax rates are the evaluation "world" (evals/world.json), and the invoices are the generated test
  documents, read and checked by the REAL pipeline in fixture mode (recorded readings: no AI is called and nothing
  is spent). The organisation is marked as sample data, has no Xero connection and can never connect a real one.

  Bank details are left off the sample readings: they would be encrypted with keys that belong to this script,
  not to the environment, so the app could not verify them. Two ready invoices are then shown as posted, marked
  "(sample data)" in their audit trail; nothing is sent to Xero.
*/

/** The generated cases used, chosen to show each kind of result. */
export const DEMO_CASES = [
  "clean-01-brightwell", "clean-02-calder", "clean-03-marlowe", "clean-04-ashgrove", "clean-05-tideway",
  "multi-vat-marlowe", "credit-1-brightwell", "new-supplier-1-kestrel", "totals-3-vat-wrong", "date-1-future", "dup-2-same-number", "statement-1-brightwell",
];

export type DemoSeedResult = { tenantId: string; slug: string; invoices: number; byStatus: Record<string, number> };

export async function seedDemo(service: SupabaseClient, opts: { adminEmail: string; slug: string; name: string; operator?: string; log?: (s: string) => void }): Promise<DemoSeedResult> {
  const log = opts.log ?? (() => {});
  if (!/^[a-z0-9][a-z0-9-]{2,40}$/.test(opts.slug)) throw new Error("The slug must be 3 to 41 lower-case letters, digits or dashes.");
  const { data: existing } = await service.from("tenants").select("id").eq("slug", opts.slug).maybeSingle();
  if (existing) throw new Error(`An organisation with the slug "${opts.slug}" already exists. Choose another slug; nothing was changed.`);

  // The admin: an existing user, found by email (paged).
  let adminId: string | null = null;
  for (let page = 1; page <= 20 && !adminId; page++) {
    const { data, error } = await service.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error("Could not list users.");
    adminId = data.users.find((u) => u.email?.toLowerCase() === opts.adminEmail.toLowerCase())?.id ?? null;
    if (data.users.length < 200) break;
  }
  if (!adminId) throw new Error(`No user has the email ${opts.adminEmail}. They must sign up (and set up two-step verification) first.`);

  const tenantId = randomUUID();
  const must = (what: string) => ({ error }: { error: { code?: string } | null }) => {
    if (error) throw new Error(`Could not create ${what} (database code ${error.code ?? "unknown"}).`);
  };
  must("the organisation")(await service.from("tenants").insert({ id: tenantId, name: opts.name, slug: opts.slug, is_sample: true }));
  must("the membership")(await service.from("memberships").insert({ user_id: adminId, tenant_id: tenantId, role: "admin" }));
  // Modules are granted explicitly (never by default), through the audited operator function.
  const grant = await service.rpc("operator_set_entitlement", { p_tenant_slug: opts.slug, p_module: "ap", p_status: "active", p_starts_on: null, p_ends_on: null, p_operator: opts.operator ?? "npm run demo:seed", p_reason: "Sample organisation: accounts payable." });
  if (grant.error) throw new Error(`Could not grant accounts payable (${grant.error.message}).`);
  log(`Created ${opts.name} (${opts.slug}), admin ${opts.adminEmail}, with accounts payable granted.`);

  await seedReferenceData(service, tenantId);
  log(`Added ${world.suppliers.length} suppliers, ${world.chart.length} accounts, ${world.tax_rates.length} tax rates.`);

  // The invoices: generated documents, through the real pipeline in fixture mode.
  const dir = mkdtempSync(join(tmpdir(), "clearpost-demo-"));
  try {
    const { cases } = await generateAll(dir);
    const index = loadFixtureIndex(join(dir, "index.json"));
    const provider = createFixtureProvider(index, { transform: (_c, raw) => ({ ...raw, bank: { sort_code: "", account_number: "", iban: "" } }) });
    const coding = createFixtureCodingProvider((docKey) => (docKey ? (index[docKey]?.nominal ?? null) : null));
    const keyring = parseKeyring(`1:${Buffer.alloc(32, 7).toString("base64")}`);
    const chosen = DEMO_CASES.map((id) => cases.find((c) => c.id === id)).filter((c): c is NonNullable<typeof c> => !!c);
    for (const c of chosen) {
      const id = randomUUID();
      const bytes = new Uint8Array(readFileSync(join(dir, c.file)));
      const path = invoicePath(tenantId, id);
      const up = await service.storage.from(INVOICE_BUCKET).upload(path, bytes, { contentType: c.file.endsWith(".pdf") ? "application/pdf" : "image/png", upsert: true });
      if (up.error) throw new Error("Could not store a sample document.");
      must("an invoice")(await service.from("invoices").insert({ id, tenant_id: tenantId, source: "upload", status: "received", file_path: path }));
      await runIntake(service, id, tenantId);
      await runExtract(service, id, tenantId, { provider, guardFor: () => new RunSpendGuard(1), bankHashKey: Buffer.alloc(32, 9), keyring, usdGbpRate: 0.79 });
      await runCheck(service, id, tenantId, { codingProvider: coding, guardFor: () => new RunSpendGuard(1), usdGbpRate: 0.79 });
    }
    // Two ready invoices shown as already posted (sample data: nothing goes to Xero).
    const { data: ready } = await service.from("invoices").select("id").eq("tenant_id", tenantId).eq("status", "ready").limit(2);
    for (const r of ready ?? []) {
      const at = new Date().toISOString();
      must("a posted sample")(await service.from("invoices").update({ status: "posted", approver_id: adminId, approved_at: at, posted_at: at, xero_invoice_id: `DEMO-${r.id.slice(0, 8)}` }).eq("id", r.id));
      await recordSystemEvent(service, { tenantId, invoiceId: r.id, type: "invoice.posted_to_xero", detail: { summary: "Posted to Xero as a draft bill (sample data: nothing was sent)." } });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const { data: all } = await service.from("invoices").select("status").eq("tenant_id", tenantId);
  const byStatus: Record<string, number> = {};
  for (const r of all ?? []) byStatus[r.status as string] = (byStatus[r.status as string] ?? 0) + 1;
  log(`Added ${(all ?? []).length} sample invoices: ${Object.entries(byStatus).map(([k, v]) => `${v} ${k}`).join(", ")}.`);
  return { tenantId, slug: opts.slug, invoices: (all ?? []).length, byStatus };
}

const must = (what: string) => ({ error }: { error: { code?: string } | null }) => {
  if (error) throw new Error(`Could not create ${what} (database code ${error.code ?? "unknown"}).`);
};

/** The synthetic world's suppliers, chart, tax rates, cost centres and coding history, as a Xero sync would leave them. */
export async function seedReferenceData(service: SupabaseClient, tenantId: string): Promise<Map<string, string>> {
  const supplierIds = new Map<string, string>();
  for (const s of world.suppliers) supplierIds.set(s.id, randomUUID());
  must("the suppliers")(
    await service.from("suppliers").insert(world.suppliers.map((s) => ({ id: supplierIds.get(s.id), tenant_id: tenantId, xero_contact_id: `demo-${s.xero_contact_id}`, name: s.name, tax_number: (s as { tax_number?: string }).tax_number ?? null, is_supplier: true, default_tax_type: "INPUT2" }))),
  );
  must("the chart of accounts")(
    await service.from("nominal_accounts").insert(world.chart.map((a, i) => ({ tenant_id: tenantId, xero_account_id: `demo-acc-${i}`, code: a.code, name: a.name, type: a.type, class: a.class, status: a.status, tax_type: a.tax_type }))),
  );
  must("the tax rates")(await service.from("tax_rates").insert(world.tax_rates.map((t) => ({ tenant_id: tenantId, ...t }))));
  must("the cost centres")(
    await service.from("tracking_options").insert(world.tracking.map((t, i) => ({ tenant_id: tenantId, xero_category_id: "demo-cat-1", category_name: t.category, xero_option_id: `demo-opt-${i}`, option_name: t.option }))),
  );
  must("the coding history")(
    await service.from("supplier_coding_history").insert(world.coding_history.map((h) => ({ tenant_id: tenantId, supplier_id: supplierIds.get(h.supplier_id), nominal: h.nominal, tax_type: h.tax_type, uses: h.uses }))),
  );
  must("the coding rules")(
    await service.from("coding_rules").insert(world.coding_rules.map((r) => ({ tenant_id: tenantId, supplier_id: r.supplier_id ? supplierIds.get(r.supplier_id) : null, match_text: r.match_text, nominal: r.nominal, tax_type: r.tax_type, source: "manual" }))),
  );
  return supplierIds;
}
