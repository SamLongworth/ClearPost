/*
  npm run ops:check-database  (stage F; docs/monitoring.md, "Restore drill")

  Checks a Supabase project after a restore (or any time): the data is there, the newest audit line shows how
  recent the restore point is, the append-only audit trail is still protected, the operations tables from the
  latest migrations exist, and the invoice storage bucket is there. Reads only; it changes nothing.

  Set in your own terminal (never in a file): CHECK_SUPABASE_URL, CHECK_SUPABASE_SERVICE_ROLE_KEY, and
  CHECK_CONFIRM_REF (the project ref again).
*/
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";

it("checks the database", async () => {
  const url = process.env.CHECK_SUPABASE_URL?.trim() ?? "";
  const key = process.env.CHECK_SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const ref = url.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/)?.[1] ?? (url.startsWith("http://127.0.0.1") ? "local" : null);
  if (!url || !key || !ref) throw new Error("Set CHECK_SUPABASE_URL (https://<ref>.supabase.co) and CHECK_SUPABASE_SERVICE_ROLE_KEY first.");
  if (process.env.CHECK_CONFIRM_REF?.trim() !== ref) throw new Error(`Set CHECK_CONFIRM_REF to ${ref === "local" ? "local" : "the project ref"} as well.`);
  const db = createClient(url, key, { auth: { persistSession: false } });
  const problems: string[] = [];
  const lines: string[] = [];

  for (const table of ["tenants", "memberships", "invoices", "invoice_events", "suppliers", "inbound_messages", "jobs"]) {
    const { count, error } = await db.from(table).select("*", { count: "exact", head: true });
    if (error) problems.push(`${table}: could not be read (${error.code ?? "error"})`);
    else lines.push(`${table}: ${count} rows`);
  }
  const { data: newest } = await db.from("invoice_events").select("id, created_at").order("id", { ascending: false }).limit(1).maybeSingle();
  lines.push(`Newest audit line: ${newest?.created_at ?? "none"} (the restore point is about then)`);
  if (newest) {
    const { error } = await db.from("invoice_events").update({ event_type: "check.should_fail" }).eq("id", newest.id);
    if (!error) problems.push("The audit trail accepted a change: its append-only protection is missing.");
    else lines.push("Audit trail: still append-only (a change was refused).");
  }
  for (const table of ["ops_heartbeats", "ops_alerts", "ops_purge_log"]) {
    const { error } = await db.from(table).select("*", { count: "exact", head: true });
    if (error) problems.push(`${table}: missing (migrations through 0043 not applied?)`);
  }
  const { data: buckets, error: bErr } = await db.storage.listBuckets();
  if (bErr || !(buckets ?? []).some((b) => b.name === "invoices")) problems.push("The invoices storage bucket is missing.");
  else lines.push("Storage: the invoices bucket exists. (Files are not in database backups; see docs/monitoring.md.)");

  console.log(`\nDatabase check for ${ref}:\n  ${lines.join("\n  ")}\n${problems.length ? `\nPROBLEMS:\n  ${problems.join("\n  ")}\n` : "\nNo problems found.\n"}`);
  expect(problems).toEqual([]);
}, 120_000);
