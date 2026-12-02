/*
  Runs once before and once after the integration suite. Clears jobs that test tenants left queued or
  running (for example a retry whose test file was already deleted), so a later run's worker never picks
  them up and fails on a missing file. Only tenants whose slug starts with "int-" are touched: the dev seed
  tenants and their jobs are left alone. Local stack only.
*/
import { createClient } from "@supabase/supabase-js";

async function clearTestJobs(): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url?.startsWith("http://127.0.0.1") || !key) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
  const service = createClient(url, key, { auth: { persistSession: false } });
  const { data: tenants, error } = await service.from("tenants").select("id").like("slug", "int-%");
  if (error) throw new Error("Could not list test tenants.");
  const ids = (tenants ?? []).map((t) => t.id as string);
  if (ids.length === 0) return;
  // In batches: test tenants pile up across runs, and one request with every id is too long (HTTP 414).
  for (let i = 0; i < ids.length; i += 100) {
    const { error: delError } = await service.from("jobs").delete().in("tenant_id", ids.slice(i, i + 100)).in("status", ["queued", "running"]);
    if (delError) throw new Error("Could not clear leftover test jobs.");
  }
  // Invoices that earlier test runs left mid-extraction (for example a spending-limit test) would otherwise
  // pile up and be swept by the next run's sweeper tests. Park them as failed.
  // Likewise uploads that a test deliberately never processed (the intake safety-net tests).
  for (let i = 0; i < ids.length; i += 100) {
    const { error: parkError } = await service.from("invoices").update({ status: "failed", error: "Left over from an earlier test run." }).in("tenant_id", ids.slice(i, i + 100)).in("status", ["extracting", "received"]);
    if (parkError) throw new Error("Could not park leftover test invoices.");
  }
  // Pretend Xero connections left by a test that stopped early: they would count towards the connection
  // limit on Connect, and the scheduler would try to sync them.
  for (let i = 0; i < ids.length; i += 100) {
    const { error: connError } = await service.from("connections").delete().in("tenant_id", ids.slice(i, i + 100)).eq("provider", "xero");
    if (connError) throw new Error("Could not remove leftover test connections.");
  }
}

export default async function setup(): Promise<() => Promise<void>> {
  await clearTestJobs();
  return clearTestJobs;
}
