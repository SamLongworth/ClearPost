import { defineConfig } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { localSupabase } from "../e2e/support/env";

// Config for `npm run marketing:screenshots`. It builds and serves the app in production mode on its own port
// (so it never collides with a running `next dev`), pointed at the LOCAL Supabase stack (keys from
// `supabase status`, never from .env files), with AI in fixture mode.
const PORT = 3102;
export const SHOT_BASE_URL = `http://localhost:${PORT}`;
const sb = localSupabase();
const env = {
  NEXT_PUBLIC_SUPABASE_URL: sb.url,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: sb.anonKey,
  SUPABASE_SERVICE_ROLE_KEY: sb.serviceKey,
  AI_PROVIDER: "fixture",
  APP_BASE_URL: SHOT_BASE_URL,
  CRON_SECRET: randomBytes(24).toString("hex"),
  EMAIL_TRANSPORT: "outbox",
  BANK_HASH_KEY: randomBytes(32).toString("base64"),
};
Object.assign(process.env, env);

export default defineConfig({
  testDir: ".",
  testMatch: /marketing-screenshots\.ts$/,
  timeout: 180_000,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: SHOT_BASE_URL, viewport: { width: 1280, height: 900 } },
  webServer: {
    // NEXT_PUBLIC_* values are inlined at build time, so the build gets the same environment.
    command: `npx next build && npx next start -p ${PORT}`,
    url: `${SHOT_BASE_URL}/login`,
    cwd: "..", // relative to this config's folder: the project root
    reuseExistingServer: false,
    timeout: 600_000,
    env,
  },
});
