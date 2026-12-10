/*
  npm run ops:entitlement  (docs/module-entitlements.md; docs/runbook.md, "Onboarding a client")

  Grant, change or remove a module for one organisation, in the project named by ENTITLEMENT_SUPABASE_URL with
  ENTITLEMENT_SUPABASE_SERVICE_ROLE_KEY (set in your own terminal, never in a file; ENTITLEMENT_CONFIRM_REF repeats
  the project ref). ENTITLEMENT_SLUG names the organisation and ENTITLEMENT_CONFIRM_SLUG repeats it.
    To look:   leave ENTITLEMENT_STATUS unset. Shows the organisation's modules; changes nothing.
    To change: ENTITLEMENT_STATUS (active, suspended or ended), ENTITLEMENT_OPERATOR (your name) and
               ENTITLEMENT_REASON (the organisation's admins see it in their activity log). Optional:
               ENTITLEMENT_MODULE (default ap), ENTITLEMENT_STARTS_ON and ENTITLEMENT_ENDS_ON (YYYY-MM-DD, UK days).
  Every change goes through operator_set_entitlement: audited, and suspending or ending accounts payable clears
  approvals not yet sent to Xero (they need a new review and approval).
*/
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";

const env = (k: string) => process.env[k]?.trim() ?? "";
const day = (k: string) => {
  const v = env(k);
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(`${k} must be a date as YYYY-MM-DD.`);
  return v;
};

it("grants, changes or shows an organisation's modules", async () => {
  const url = env("ENTITLEMENT_SUPABASE_URL");
  const key = env("ENTITLEMENT_SUPABASE_SERVICE_ROLE_KEY");
  const ref = url.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/)?.[1] ?? (url.startsWith("http://127.0.0.1") ? "local" : null);
  if (!url || !key || !ref) throw new Error("Set ENTITLEMENT_SUPABASE_URL (https://<ref>.supabase.co) and ENTITLEMENT_SUPABASE_SERVICE_ROLE_KEY first.");
  if (env("ENTITLEMENT_CONFIRM_REF") !== ref) throw new Error(`Set ENTITLEMENT_CONFIRM_REF to ${ref === "local" ? "local" : "the project ref"} as well.`);
  const slug = env("ENTITLEMENT_SLUG");
  if (!slug || env("ENTITLEMENT_CONFIRM_SLUG") !== slug) throw new Error("Set ENTITLEMENT_SLUG, and ENTITLEMENT_CONFIRM_SLUG to the same slug.");
  const service = createClient(url, key, { auth: { persistSession: false } });

  const { data: tenant } = await service.from("tenants").select("id, name").eq("slug", slug).maybeSingle();
  if (!tenant) throw new Error(`No organisation has the slug "${slug}". Nothing was changed.`);
  const show = async () => {
    const { data } = await service.from("module_entitlements").select("module_key, status, starts_on, ends_on, changed_by, updated_at").eq("tenant_id", tenant.id);
    console.log(`\n${tenant.name} (${slug})`);
    if (!data?.length) console.log("  No modules.");
    for (const e of data ?? []) {
      console.log(`  ${e.module_key}: ${e.status}${e.starts_on ? ` from ${e.starts_on}` : ""}${e.ends_on ? ` until ${e.ends_on}` : ""} (last changed by ${e.changed_by ?? "?"}, ${String(e.updated_at).slice(0, 16)})`);
    }
  };

  const status = env("ENTITLEMENT_STATUS");
  if (!status) {
    await show();
    return;
  }
  const { data, error } = await service.rpc("operator_set_entitlement", {
    p_tenant_slug: slug,
    p_module: env("ENTITLEMENT_MODULE") || "ap",
    p_status: status,
    p_starts_on: day("ENTITLEMENT_STARTS_ON"),
    p_ends_on: day("ENTITLEMENT_ENDS_ON"),
    p_operator: env("ENTITLEMENT_OPERATOR"),
    p_reason: env("ENTITLEMENT_REASON"),
  });
  if (error) throw new Error(`Refused: ${error.message}`);
  const r = data as { from: string | null; to: string; live_today: boolean; approvals_cleared?: number; jobs_cancelled?: number };
  console.log(`\nChanged: ${r.from ?? "none"} -> ${r.to}${r.live_today ? " (live today)" : " (not live today)"}.`);
  if (r.approvals_cleared !== undefined) console.log(`Approvals cleared (need a new review): ${r.approvals_cleared}. Queued jobs cancelled: ${r.jobs_cancelled}.`);
  await show();
  expect(r.to).toBe(status);
});
