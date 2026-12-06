import { defineConfig, devices } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { localSupabase } from "./e2e/support/env";

// Retakes the marketing screenshots from the seeded sample organisation (npm run marketing:screens). Its own dev
// server on port 3106, pointed at the LOCAL Supabase stack only (keys from `supabase status`, never .env files),
// with AI in fixture mode. See screens/marketing-screenshots.spec.ts for the safeguards.
const sb = localSupabase();
export const SCREENS_PORT = 3106;

export default defineConfig({
  testDir: "screens",
  timeout: 300_000,
  expect: { timeout: 20_000 },
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${SCREENS_PORT}`, ...devices["Desktop Chrome"], channel: "chrome", // the installed Chrome: it has the PDF viewer the invoice screen uses
    viewport: { width: 1040, height: 900 }, deviceScaleFactor: 2 },
  webServer: {
    command: `npm run dev -- --port ${SCREENS_PORT}`,
    url: `http://localhost:${SCREENS_PORT}/login`,
    reuseExistingServer: false,
    timeout: 240_000,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: sb.url,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: sb.anonKey,
      SUPABASE_SERVICE_ROLE_KEY: sb.serviceKey,
      AI_PROVIDER: "fixture",
      APP_BASE_URL: `http://localhost:${SCREENS_PORT}`,
      CRON_SECRET: randomBytes(24).toString("hex"),
      EMAIL_TRANSPORT: "outbox",
      BANK_HASH_KEY: randomBytes(32).toString("base64"),
    },
  },
});
