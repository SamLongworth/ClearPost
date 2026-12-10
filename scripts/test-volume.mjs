// Runs the 500-invoice volume test against the LOCAL Supabase stack, taking the URL and service key from
// `supabase status` (never from .env files). Writes docs/volume-test.md. Set VOLUME_COUNT for another size.
import { execSync, spawnSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: status.API_URL, SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY, NEXT_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY };
const r = spawnSync("npx", ["vitest", "run", "--config", "vitest.tasks.config.mts", "tasks/volume.task.ts"], { env, stdio: "inherit", shell: true });
process.exit(r.status ?? 1);
