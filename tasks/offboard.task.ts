/*
  npm run ops:offboard  (stage G; docs/offboarding.md)

  One step at a time, for one organisation, in the project named by OFFBOARD_SUPABASE_URL with
  OFFBOARD_SUPABASE_SERVICE_ROLE_KEY (set in your own terminal, never in a file; OFFBOARD_CONFIRM_REF repeats the
  project ref). OFFBOARD_SLUG names the organisation and OFFBOARD_STEP is stop, export or purge.
    stop:   OFFBOARD_OPERATOR (your name).
    export: writes exports/<slug>-<date>/ (never committed), or OFFBOARD_EXPORT_DIR.
    purge:  OFFBOARD_CONFIRM_SLUG (the slug again), OFFBOARD_OPERATOR, OFFBOARD_REASON, OFFBOARD_MIN_DAYS (the agreed
            period), and OFFBOARD_DELETE_USERS=yes to delete people who belonged to no other organisation.
*/
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { exportTenant, findTenant, purgeTenant, stopTenant } from "@/modules/ops/offboard";

const env = (k: string) => process.env[k]?.trim() ?? "";

it("runs one offboarding step", async () => {
  const url = env("OFFBOARD_SUPABASE_URL");
  const key = env("OFFBOARD_SUPABASE_SERVICE_ROLE_KEY");
  const ref = url.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/)?.[1] ?? (url.startsWith("http://127.0.0.1") ? "local" : null);
  if (!url || !key || !ref) throw new Error("Set OFFBOARD_SUPABASE_URL (https://<ref>.supabase.co) and OFFBOARD_SUPABASE_SERVICE_ROLE_KEY first.");
  if (env("OFFBOARD_CONFIRM_REF") !== ref) throw new Error(`Set OFFBOARD_CONFIRM_REF to ${ref === "local" ? "local" : "the project ref"} as well.`);
  const step = env("OFFBOARD_STEP");
  if (!["stop", "export", "purge"].includes(step)) throw new Error("Set OFFBOARD_STEP to stop, export or purge.");
  const service = createClient(url, key, { auth: { persistSession: false } });
  const t = await findTenant(service, env("OFFBOARD_SLUG"));
  console.log(`\n${t.name} (${t.slug})${t.offboarded_at ? `, offboarding since ${t.offboarded_at.slice(0, 10)}` : ""}`);

  if (step === "stop") {
    if (!env("OFFBOARD_OPERATOR")) throw new Error("Set OFFBOARD_OPERATOR to your name.");
    const r = await stopTenant(service, t, env("OFFBOARD_OPERATOR"));
    console.log(`Stopped: email intake off, ${r.xeroConnections} Xero connection(s) disconnected, ${r.jobsCancelled} queued job(s) cancelled. The agreed period runs from ${r.offboardedAt.slice(0, 10)}.`);
    if (r.xeroConnections) console.log("The next worker run revokes Clearpost's access in Xero and deletes the keys; the activity log records whether Xero confirmed it.");
  } else if (step === "export") {
    const dir = env("OFFBOARD_EXPORT_DIR") || join("exports", `${t.slug}-${new Date().toISOString().slice(0, 10)}`);
    const r = await exportTenant(service, t, dir);
    console.log(`Exported to ${dir}: ${r.invoices} invoices, ${r.auditLines} audit lines, ${r.documents} documents. It holds client data: send it securely, then delete your copy.`);
  } else {
    const days = Number(env("OFFBOARD_MIN_DAYS"));
    if (!Number.isInteger(days) || days < 0) throw new Error("Set OFFBOARD_MIN_DAYS to the agreed number of days after offboarding.");
    const r = await purgeTenant(service, t, { confirmSlug: env("OFFBOARD_CONFIRM_SLUG"), operator: env("OFFBOARD_OPERATOR"), reason: env("OFFBOARD_REASON"), minDays: days, deleteUsers: env("OFFBOARD_DELETE_USERS") === "yes" });
    console.log(`Purged: ${r.files} file(s), ${JSON.stringify(r.counts)}, ${r.usersDeleted} user account(s) deleted. Recorded in ops_purge_log.`);
  }
  expect(true).toBe(true);
}, 600_000);
