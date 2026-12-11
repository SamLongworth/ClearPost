import { defineConfig } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { localSupabase } from "./e2e/support/env";

// Config for `npm run test:marketing`: browser tests of the landing page. Production build on its own port, with the
// page published (MARKETING_PUBLISHED=true), signed out, so no sign-in and no data are involved. The local Supabase
// keys (from `supabase status`, never .env files) are only there so the proxy's session check can run.
// Flagged claims (docs/LANDING_REDESIGN.md section 5) are off here; playwright.marketing-flags.config.ts runs
// tests/marketing/*.flags.spec.ts with them on, and playwright.marketing-staging.config.ts runs *.staging.spec.ts as
// a staging deployment (CLEARPOST_ENV=staging with a complete set of made-up settings, so the server starts).
export function marketingConfig({ flags = false, staging = false, capture = false, port = 3103 }: { flags?: boolean; staging?: boolean; capture?: boolean; port?: number } = {}) {
  const baseUrl = `http://localhost:${port}`;
  // The page needs no data. If the local stack is not running, placeholder values stand in: a signed-out visit never reaches it.
  let sb: ReturnType<typeof localSupabase>;
  try {
    sb = localSupabase();
  } catch {
    sb = { url: "http://127.0.0.1:54321", anonKey: "placeholder-anon-key", serviceKey: "placeholder-service-key" } as ReturnType<typeof localSupabase>;
  }
  const flag = flags ? "true" : "false";
  const env: Record<string, string | undefined> = {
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
    ...(staging ? stagingSettings(baseUrl) : {}),
  };
  const match = capture ? /\.capture\.tsx?$/ : flags ? /\.flags\.spec\.ts$/ : staging ? /\.staging\.spec\.ts$/ : undefined;
  return defineConfig({
    testDir: "tests/marketing",
    testMatch: match,
    testIgnore: match ? undefined : /\.(flags|staging)\.spec\.ts$/,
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
      env: Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)) as Record<string, string>,
    },
  });
}

/**
 * A staging deployment's settings, all made up here (random each run, never real): enough for the deployment check
 * to let the server start. The lead secret is left out on purpose, so the draft notice has something to say.
 */
function stagingSettings(baseUrl: string): Record<string, string | undefined> {
  const b64 = (n: number) => randomBytes(n).toString("base64");
  return {
    CLEARPOST_ENV: "staging",
    CLEARPOST_PRODUCTION_SUPABASE_REF: "not-created",
    NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: `sb_publishable_${randomBytes(20).toString("hex")}`,
    SUPABASE_SERVICE_ROLE_KEY: `sb_secret_${randomBytes(20).toString("hex")}`,
    APP_BASE_URL: "https://staging.example.test",
    ENCRYPTION_KEYS: `1:${b64(32)}`,
    ENCRYPTION_KEY_CURRENT: "1",
    BANK_HASH_KEY: b64(32),
    CRON_SECRET: randomBytes(24).toString("hex"),
    XERO_CLIENT_ID: "client-id",
    XERO_CLIENT_SECRET: b64(30),
    XERO_REDIRECT_URI: "https://staging.example.test/api/xero/callback",
    AI_PROVIDER: "live",
    ANTHROPIC_API_KEY: `key-${b64(20)}`,
    AI_SPEND_CAP_USD: "20",
    AI_TENANT_SPEND_CAP_USD: "5",
    USD_GBP_RATE: "0.79",
    NEXT_PUBLIC_SITE_URL: baseUrl,
    MARKETING_LEAD_SECRET: undefined,
  };
}

export default marketingConfig();
