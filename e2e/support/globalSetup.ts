// Before the end-to-end run (local stack only):
//  - write this run's synthetic invoice and its fixture entry;
//  - clear the test users' authenticators, so enrolment starts fresh (a key is only known to the run that
//    enrolled it);
//  - create one ready, checked invoice with a linked supplier in the test tenant, for the approval test.
import { randomInt, randomUUID } from "node:crypto";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { OUT, localSupabase, writeE2eInvoice } from "./env";

export const E2E_ADMIN = "admin@other-co.example.test";
const E2E_USERS = [E2E_ADMIN, "viewer@hartley-webb.example.test"];
const OTHER_CO = "00000000-0000-4000-8000-000000000002";

export default async function globalSetup() {
  const inv = await writeE2eInvoice();
  // Authenticator keys from an earlier run are useless once the factors are cleared below.
  for (const e of readdirSync(OUT)) if (e.startsWith("mfa-")) rmSync(join(OUT, e));
  const { url, serviceKey } = localSupabase();
  const service = createClient(url, serviceKey, { auth: { persistSession: false } });

  const { data: users, error } = await service.auth.admin.listUsers({ perPage: 200 });
  if (error) throw new Error("Could not list local users.");
  for (const email of E2E_USERS) {
    const user = users.users.find((u) => u.email === email);
    if (!user) throw new Error(`Seed user ${email} is missing: run supabase db reset.`);
    const { data: factors } = await service.auth.admin.mfa.listFactors({ userId: user.id });
    for (const f of factors?.factors ?? []) await service.auth.admin.mfa.deleteFactor({ userId: user.id, id: f.id });
  }

  // A supplier linked to a (pretend) Xero contact, and a ready invoice from it that nobody in the test uploaded.
  const { data: supplier, error: supErr } = await service
    .from("suppliers")
    .upsert({ tenant_id: OTHER_CO, xero_contact_id: "e2e-approval-supplier", name: "Larkfield Test Services Ltd", is_supplier: true }, { onConflict: "tenant_id,xero_contact_id" })
    .select("id")
    .single();
  if (supErr || !supplier) throw new Error("Could not create the test supplier.");
  const readyId = randomUUID();
  const readyNumber = `E2E-R-${randomInt(100000, 999999)}`;
  const net = randomInt(1000, 99999) / 100;
  const { error: invErr } = await service.from("invoices").insert({
    id: readyId,
    tenant_id: OTHER_CO,
    source: "upload",
    status: "ready",
    supplier_id: supplier.id,
    supplier_name_raw: "Larkfield Test Services Ltd",
    invoice_number: readyNumber,
    invoice_date: new Date().toISOString().slice(0, 10),
    currency: "GBP",
    net,
    vat: Math.round(net * 20) / 100,
    gross: Math.round(net * 120) / 100,
    nominal_suggested: "7400",
    checks: { results: [], label: "5 of 5 passed" },
    checked_at: new Date().toISOString(),
  });
  if (invErr) throw new Error("Could not create the ready test invoice.");

  writeFileSync(join(OUT, "run.json"), JSON.stringify({ ...inv, readyId, readyNumber }));
}
