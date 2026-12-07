import { defineConfig } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { localSupabase } from "./e2e/support/env";

// Config for `npm run test:marketing`: browser tests of the landing page. Production build on its own port, with the
// page published (MARKETING_PUBLISHED=true), signed out, so no sign-in and no data are involved. The local Supabase
// keys (from `supabase status`, never .env files) are only there so the proxy's session check can run.
// Flagged claims (docs/LANDING_REDESIGN.md section 5) are off here; playwright.marketing-flags.config.ts runs
// tests/marketing/*.flags.spec.ts with them on.
export function marketingConfig({ flags = false, port = 3103 }: { flags?: boolean; port?: number } = {}) {
  const baseUrl = `http://localhost:${port}`;
  // The page needs no data. If the local stack is not running, placeholder values stand in: a signed-out visit never reaches it.
  let sb: ReturnType<typeof localSupabase>;
  try {
    sb = localSupabase();
  } catch {
    sb = { url: "http://127.0.0.1:54321", anonKey: "placeholder-anon-key", serviceKey: "placeholder-service-key" } as ReturnType<typeof localSupabase>;
  }
  const flag = flags ? "true" : "false";
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: sb.url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: sb.anonKey,
    SUPABASE_SERVICE_ROLE_KEY: sb.serviceKey,
    AI_PROVIDER: "fixture",
    APP_BASE_URL: baseUrl,
    CRON_SECRET: randomBytes(24).toString("hex"),
    EMAIL_TRANSPORT: "outbox",
    BANK_HASH_KEY: randomBytes(32).toString("base64"),
    MARKETING_PUBLISHED: "true",
    // Signs the form timestamp and hashes IP addresses. A throwaway value for these tests only.
    MARKETING_LEAD_SECRET: randomBytes(32).toString("hex"),
    MARKETING_LIVE_INTAKE: flag,
    MARKETING_ICO_REGISTERED: flag,
    MARKETING_PI_INSURANCE: flag,
  };
  return defineConfig({
    testDir: "tests/marketing",
    testMatch: flags ? /\.flags\.spec\.ts$/ : undefined,
    testIgnore: flags ? undefined : /\.flags\.spec\.ts$/,
    timeout: 60_000,
    workers: 1,
    retries: 0,
    reporter: [["list"]],
    use: { baseURL: baseUrl, viewport: { width: 1280, height: 900 } },
    webServer: {
      command: `npx next build && npx next start -p ${port}`,
      url: `${baseUrl}/`,
      reuseExistingServer: false,
      timeout: 600_000,
      env,
    },
  });
}

export default marketingConfig();
