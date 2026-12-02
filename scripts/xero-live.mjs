// Runs the live Xero Demo Company check (tests/live/xeroDemo.live.ts) against the LOCAL database, using the
// Xero connection stored there. Started as `npm run xero:live`, which loads .env.local through Node's
// --env-file (for the Xero app credentials and token encryption keys); this script never reads or prints it.
// The Supabase URL and service key come from `supabase status`, so only the local stack is ever used.
import { execSync, spawnSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
  SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
  CLEARPOST_XERO_LIVE_RUN: "demo-company-only",
};
// --bank runs the bank details check (tests/live/xeroBank.live.ts) instead of the posting check.
const bank = process.argv.includes("--bank");
if (bank) env.LIVE_FILE = "tests/live/xeroBank.live.ts";
const r = spawnSync("npx", ["vitest", "run", "--config", "vitest.live.config.mts", "--reporter", "verbose", ...process.argv.slice(2).filter((a) => a !== "--bank")], { env, stdio: "inherit", shell: true });
process.exit(r.status ?? 1);
