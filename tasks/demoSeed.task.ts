/*
  npm run demo:seed  (see docs/runbook.md, "Demo organisation")

  Creates a sample organisation for sales demos in the Supabase project named by DEMO_SUPABASE_URL, with
  DEMO_SUPABASE_SERVICE_ROLE_KEY, for the existing user DEMO_ADMIN_EMAIL as its admin. DEMO_CONFIRM_REF must repeat
  the project ref, so the target is typed twice. Optional: DEMO_SLUG (default demo-sample) and DEMO_NAME.
  Set these in your own terminal; never in a file in the repository. No AI is called; nothing is sent to Xero.
*/
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { seedDemo } from "@/modules/demo/seed";

it("seeds the demo organisation", async () => {
  const url = process.env.DEMO_SUPABASE_URL?.trim() ?? "";
  const key = process.env.DEMO_SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const admin = process.env.DEMO_ADMIN_EMAIL?.trim() ?? "";
  const ref = url.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/)?.[1] ?? (url.startsWith("http://127.0.0.1") ? "local" : null);
  if (!url || !key || !admin) throw new Error("Set DEMO_SUPABASE_URL, DEMO_SUPABASE_SERVICE_ROLE_KEY and DEMO_ADMIN_EMAIL in this terminal first.");
  if (!ref) throw new Error("DEMO_SUPABASE_URL must be https://<ref>.supabase.co (or the local stack).");
  if (process.env.DEMO_CONFIRM_REF?.trim() !== ref) throw new Error(`To confirm the target, set DEMO_CONFIRM_REF to ${ref === "local" ? "local" : "the project ref"} as well.`);
  const service = createClient(url, key, { auth: { persistSession: false } });
  const result = await seedDemo(service, {
    adminEmail: admin,
    slug: process.env.DEMO_SLUG?.trim() || "demo-sample",
    name: process.env.DEMO_NAME?.trim() || "Hartley & Webb Ltd (sample data)",
    log: (s) => console.log(s),
  });
  expect(result.invoices).toBeGreaterThan(0);
}, 300_000);
