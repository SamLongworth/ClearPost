import { defineConfig, devices } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { BASE_URL, OUT, PORT, localSupabase } from "./e2e/support/env";

// End-to-end tests: a dev server on its own port, pointed at the LOCAL Supabase stack (keys from
// `supabase status`, never .env files) with AI in fixture mode, so nothing is ever sent to a model.
const sb = localSupabase();
// The test server's worker secret, for tests that run queued jobs (the cron does this in production).
process.env.E2E_CRON_SECRET ??= randomBytes(24).toString("hex");

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e/support/globalSetup.ts",
  use: { baseURL: BASE_URL, ...devices["Desktop Chrome"], viewport: { width: 1360, height: 1000 }, trace: "retain-on-failure" },
  // The setup project signs users in with two-step verification first; the tests reuse those sessions.
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    { name: "app", testIgnore: /auth\.setup\.ts/, dependencies: ["setup"] },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORT}`,
    url: `${BASE_URL}/login`,
    reuseExistingServer: false,
    timeout: 240_000,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: sb.url,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: sb.anonKey,
      SUPABASE_SERVICE_ROLE_KEY: sb.serviceKey,
      AI_PROVIDER: "fixture",
      // Links in emails (the outbox) point at this test server.
      APP_BASE_URL: BASE_URL,
      CRON_SECRET: process.env.E2E_CRON_SECRET,
      EMAIL_TRANSPORT: "outbox",
      AI_FIXTURE_INDEX: join(OUT, "index.json"),
      // Its own throwaway key, so the run does not depend on (or touch) the bank hashes made with yours.
      BANK_HASH_KEY: randomBytes(32).toString("base64"),
      // Email intake: the address shown under Settings > Email intake (no mail is ever received in tests).
      INBOUND_EMAIL_DOMAIN: "in-e2e.clearpost.example.test",
    },
  },
});
