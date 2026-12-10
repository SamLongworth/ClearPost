// Operator tool: turn a tenant's live posting to Xero on or off (migration 0034, set_live_posting).
// Only the service role can run set_live_posting, so no signed-in user (not even a tenant admin) can change
// the switch. Every change is audited with the operator's name and the reason.
//
//   npm run operator:live-posting -- --tenant <slug> --status
//   npm run operator:live-posting -- --tenant <slug> --on  --operator "<your name>" --reason "<why>" --confirm-ref <project ref>
//   npm run operator:live-posting -- --tenant <slug> --off --operator "<your name>" --reason "<why>" --confirm-ref <project ref>
//
// A change needs --confirm-ref repeating the hosted project's ref (the 20 letters in its URL), so the target is
// typed twice, as for every other operator task (security review, finding 12). --local needs --confirm-ref local.
//
// Add --local to use the local Supabase stack (URL and key from `supabase status`). Otherwise the
// environment must provide NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (for example
// `node --env-file=<operator env file> scripts/operator-live-posting.mjs ...`). Keys are never printed.
// The switch has effect only on a production server; a development machine never posts to a real organisation.
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length && !args[i + 1].startsWith("--") ? args[i + 1] : undefined;
};
class Stop extends Error {}
const fail = (msg) => {
  console.error(msg);
  throw new Stop();
};

async function main() {
  const slug = value("--tenant");
  if (!slug) fail("Name the tenant: --tenant <slug>.");
  const on = flag("--on");
  const off = flag("--off");
  const status = flag("--status");
  if ([on, off, status].filter(Boolean).length !== 1) fail("Give exactly one of --on, --off or --status.");

  let url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  let key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (flag("--local")) {
    const s = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
    url = s.API_URL;
    key = s.SERVICE_ROLE_KEY;
  }
  if (!url || !key) fail("No Supabase URL or service key. Use --local, or provide NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  const ref = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(url)?.[1] ?? (url.startsWith("http://127.0.0.1") ? "local" : null);
  if (!ref) fail("The Supabase URL must be https://<ref>.supabase.co (or the local stack).");
  const service = createClient(url, key, { auth: { persistSession: false } });

  const { data: tenant, error } = await service.from("tenants").select("id, name, slug, live_posting_enabled, live_posting_changed_at").eq("slug", slug).maybeSingle();
  if (error) fail(`Could not load the tenant (${error.code}).`);
  if (!tenant) fail(`No tenant with slug "${slug}".`);
  console.log(`Tenant: ${tenant.name} (${tenant.slug}) on ${new URL(url).host}`);
  console.log(`Live posting is ${tenant.live_posting_enabled ? "ON" : "OFF"}${tenant.live_posting_changed_at ? `, last changed ${tenant.live_posting_changed_at}` : ""}.`);
  if (status) return;

  if (value("--confirm-ref") !== ref) fail(`To change it, add --confirm-ref ${ref === "local" ? "local" : "<the project ref>"}: the ref of the project shown above, typed again. Nothing was changed.`);
  const operator = value("--operator");
  const reason = value("--reason");
  if (!operator) fail('Name yourself: --operator "<your name>".');
  if (!reason) fail('Give a reason: --reason "<why>".');
const { data: result, error: setErr } = await service.rpc("set_live_posting", { p_tenant: tenant.id, p_enabled: on, p_operator: operator, p_reason: reason });
if (setErr) fail(`Refused: ${setErr.message}`);
console.log(result === "on" || result === "off" ? `Live posting turned ${result.toUpperCase()}. Recorded in the tenant's audit trail.` : `No change: live posting is ${result}.`);
}

// Exit by setting the code (process.exit with open handles trips a libuv assertion on Windows).
main().catch((e) => {
  if (!(e instanceof Stop)) console.error(e instanceof Error ? e.message : "Failed.");
  process.exitCode = 1;
});
