// Before the end-to-end run: write this run's synthetic invoice and its fixture entry, and clear the test
// admin's authenticator so enrolment starts fresh (its key is only known to the run that enrolled it).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { OUT, localSupabase, writeE2eInvoice } from "./env";

export const E2E_ADMIN = "admin@other-co.example.test";

export default async function globalSetup() {
  const inv = await writeE2eInvoice();
  writeFileSync(join(OUT, "run.json"), JSON.stringify(inv));

  const { url, serviceKey } = localSupabase();
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } }).auth.admin;
  const { data: users, error } = await admin.listUsers({ perPage: 200 });
  if (error) throw new Error("Could not list local users.");
  const user = users.users.find((u) => u.email === E2E_ADMIN);
  if (!user) throw new Error(`Seed user ${E2E_ADMIN} is missing: run supabase db reset.`);
  const { data: factors } = await admin.mfa.listFactors({ userId: user.id });
  for (const f of factors?.factors ?? []) await admin.mfa.deleteFactor({ userId: user.id, id: f.id });
}
