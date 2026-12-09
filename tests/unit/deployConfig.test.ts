import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appEnv, isDeployment, isProduction } from "@/lib/env/appEnv";
import { supabaseKeyProblem } from "@/lib/env/supabaseKeys";
import { checkDeployConfig, DAILY_WORKER_SCHEDULE, isValidCron, PRODUCTION_WORKER_SCHEDULE, runsAtMostDaily, supabaseRef, workerSchedule } from "@/lib/env/deployConfig";
import { contentSecurityPolicy, newNonce, staticSecurityHeaders } from "@/lib/security/headers";
import { mustRefuseNonDemo } from "@/lib/xero/demoOnly";
import { config as vercelConfig } from "@/vercel";

// Throwaway values made up inside this test (random each run): never real settings.
const b64 = (n: number) => randomBytes(n).toString("base64");
const STAGING_REF = "abcdefghijklmnopqrst";
const PROD_REF = "zyxwvutsrqponmlkjihg";
function stagingEnv(over: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    NODE_ENV: "production",
    VERCEL: "1",
    VERCEL_ENV: "production",
    CLEARPOST_ENV: "staging",
    CLEARPOST_PRODUCTION_SUPABASE_REF: PROD_REF,
    NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING_REF}.supabase.co`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: `sb_publishable_${randomBytes(20).toString("hex")}`,
    SUPABASE_SERVICE_ROLE_KEY: `sb_secret_${randomBytes(20).toString("hex")}`,
    APP_BASE_URL: "https://staging.example.test",
    ENCRYPTION_KEYS: `1:${b64(32)}`,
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
    ...over,
  };
}
const prodEnv = (over: Record<string, string | undefined> = {}) =>
  stagingEnv({
    CLEARPOST_ENV: "production",
    NEXT_PUBLIC_SUPABASE_URL: `https://${PROD_REF}.supabase.co`,
    APP_BASE_URL: "https://app.example.test",
    XERO_REDIRECT_URI: "https://app.example.test/api/xero/callback",
    AI_SPEND_CAP_USD: "200",
    RETENTION_MODE: "dry-run",
    SENTRY_DSN: "https://abc@o1.ingest.de.sentry.io/1",
    CLEARPOST_PLAN: "paid",
    CLEARPOST_WORKER_SCHEDULE: PRODUCTION_WORKER_SCHEDULE,
    // The marketing site (production only).
    MARKETING_PUBLISHED: "true",
    MARKETING_LIVE_INTAKE: "false",
    MARKETING_ICO_REGISTERED: "false",
    MARKETING_PI_INSURANCE: "false",
    MARKETING_CLAIMS_VERIFIED: "true",
    MARKETING_LEAD_SECRET: "m".repeat(40),
    NEXT_PUBLIC_SITE_URL: "https://www.example.test",
    // Sending email (required in production).
    EMAIL_TRANSPORT: "postmark",
    POSTMARK_SERVER_TOKEN: "00000000-0000-4000-8000-0000000000aa",
    POSTMARK_FROM_ADDRESS: "notifications@clearpost.co.uk",
    OPERATOR_ALERT_EMAIL: "operator@clearpost.co.uk",
    // Email intake (required in production).
    POSTMARK_INBOUND_USER: "postmark",
    POSTMARK_INBOUND_PASSWORD: randomBytes(24).toString("hex"),
    INBOUND_EMAIL_DOMAIN: "in.example.test",
    ...over,
  });
const errorsFor = (env: Record<string, string | undefined>, phase: "build" | "runtime" = "build") => checkDeployConfig(env, phase).errors;

describe("which environment", () => {
  it("is explicit on deployments; NODE_ENV=production alone is not production", () => {
    expect(appEnv({ NODE_ENV: "production" })).toBe("development");
    expect(appEnv({ NODE_ENV: "test" })).toBe("test");
    expect(appEnv({ CLEARPOST_ENV: "staging", NODE_ENV: "production" })).toBe("staging");
    expect(isProduction({ CLEARPOST_ENV: "production" })).toBe(true);
    expect(isProduction({ CLEARPOST_ENV: "staging", NODE_ENV: "production" })).toBe(false);
    expect(() => appEnv({ CLEARPOST_ENV: "prod" })).toThrow('must be "staging" or "production"');
    expect(isDeployment({ VERCEL: "1" })).toBe(true);
    expect(isDeployment({ NODE_ENV: "production" })).toBe(false);
  });
});

describe("Supabase keys", () => {
  const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.signature_part_here`;
  it("accepts the new and the legacy shapes, each only in its own place", () => {
    expect(supabaseKeyProblem("anon", `sb_publishable_${"x".repeat(30)}`)).toBeNull();
    expect(supabaseKeyProblem("service", `sb_secret_${"x".repeat(30)}`)).toBeNull();
    expect(supabaseKeyProblem("anon", jwt("anon"))).toBeNull();
    expect(supabaseKeyProblem("service", jwt("service_role"))).toBeNull();
  });

  it("catches the usual mistakes, without echoing the value", () => {
    const secret = `sb_secret_${"y".repeat(30)}`;
    expect(supabaseKeyProblem("anon", secret)).toContain("SECRET key");
    expect(supabaseKeyProblem("service", `sb_publishable_${"y".repeat(30)}`)).toContain("PUBLISHABLE key");
    expect(supabaseKeyProblem("anon", jwt("service_role"))).toContain('"service_role"');
    expect(supabaseKeyProblem("service", jwt("anon"))).toContain('"anon"');
    expect(supabaseKeyProblem("anon", "sb_publishable_abc")).toContain("cut short");
    expect(supabaseKeyProblem("anon", "sb_publishable_" + "z".repeat(20) + " " + "z".repeat(20))).toContain("space");
    expect(supabaseKeyProblem("anon", "some-random-text")).toContain("not in a recognised format");
    expect(supabaseKeyProblem("anon", "")).toContain("empty");
    expect(supabaseKeyProblem("anon", secret) ?? "").not.toContain("yyyy");
  });

  it("the deployment guard refuses a wrong key, naming the variable", () => {
    const text = errorsFor(stagingEnv({ NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-test-value" })).join("\n");
    expect(text).toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY");
    expect(text).toContain("not in a recognised format");
    expect(text).not.toContain("anon-test-value");
    expect(errorsFor(stagingEnv({ SUPABASE_SERVICE_ROLE_KEY: `sb_publishable_${"q".repeat(30)}` })).join()).toContain("PUBLISHABLE key");
  });
});

describe("deployment guard", () => {
  it("a complete staging setup on the free plan passes, with the daily worker", () => {
    expect(errorsFor(stagingEnv())).toEqual([]);
    expect(workerSchedule(stagingEnv())).toBe(DAILY_WORKER_SCHEDULE);
  });

  it("a complete production setup on the paid plans passes", () => {
    expect(errorsFor(prodEnv())).toEqual([]);
  });

  it("production needs the marketing settings: every flag set, the lead secret, the site address", () => {
    const errors = errorsFor(prodEnv({ MARKETING_PUBLISHED: undefined, MARKETING_LIVE_INTAKE: "", MARKETING_ICO_REGISTERED: "yes", MARKETING_CLAIMS_VERIFIED: "false", MARKETING_LEAD_SECRET: "short", NEXT_PUBLIC_SITE_URL: "http://www.example.test/page" }));
    const text = errors.join("\n");
    for (const name of ["MARKETING_PUBLISHED", "MARKETING_LIVE_INTAKE", "MARKETING_ICO_REGISTERED", "MARKETING_CLAIMS_VERIFIED", "MARKETING_LEAD_SECRET", "NEXT_PUBLIC_SITE_URL"]) expect(text, name).toContain(name);
    expect(text).not.toContain("MARKETING_PI_INSURANCE");
    expect(text).not.toContain("short");
  });

  it("staging builds without any marketing setting (it shows a draft notice instead)", () => {
    expect(errorsFor(stagingEnv()).filter((e) => /MARKETING|NEXT_PUBLIC_SITE_URL/.test(e))).toEqual([]);
  });

  it("a deploy with nothing set is refused, naming every variable and never a value", () => {
    const errors = errorsFor({ VERCEL: "1", NODE_ENV: "production" });
    const text = errors.join("\n");
    for (const name of ["CLEARPOST_ENV", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "ENCRYPTION_KEYS", "BANK_HASH_KEY", "CRON_SECRET", "XERO_CLIENT_ID", "XERO_REDIRECT_URI", "ANTHROPIC_API_KEY", "AI_SPEND_CAP_USD", "APP_BASE_URL"]) {
      expect(text, name).toContain(name);
    }
  });

  it("never prints a value", () => {
    const env = stagingEnv({ CRON_SECRET: "short-secret-value", BANK_HASH_KEY: "not-base64-secret!!", XERO_CLIENT_SECRET: "xero-secret-value-1" });
    const text = errorsFor(env).join("\n");
    for (const v of ["short-secret-value", "not-base64-secret!!", "xero-secret-value-1", env.SUPABASE_SERVICE_ROLE_KEY!, env.ANTHROPIC_API_KEY!]) expect(text).not.toContain(v);
  });

  it("refuses production without the paid-plan settings", () => {
    expect(errorsFor(prodEnv({ CLEARPOST_PLAN: undefined })).join()).toContain("CLEARPOST_PLAN=paid");
    expect(errorsFor(prodEnv({ CLEARPOST_PLAN: "free" })).join()).toContain("Production needs the paid plans");
    expect(errorsFor(prodEnv({ CLEARPOST_WORKER_SCHEDULE: undefined })).join()).toContain("every ten minutes");
    expect(errorsFor(prodEnv({ CLEARPOST_WORKER_SCHEDULE: "0 6 * * *" })).join()).toContain("every ten minutes");
  });

  it("on the free plan, refuses a worker schedule more often than daily (Vercel would fail the deploy anyway)", () => {
    expect(errorsFor(stagingEnv({ CLEARPOST_WORKER_SCHEDULE: "*/10 * * * *" })).join()).toContain("needs Vercel Pro");
    expect(errorsFor(stagingEnv({ CLEARPOST_WORKER_SCHEDULE: "0 */6 * * *" })).join()).toContain("needs Vercel Pro");
    expect(errorsFor(stagingEnv({ CLEARPOST_WORKER_SCHEDULE: "30 5 * * *" }))).toEqual([]);
    expect(errorsFor(stagingEnv({ CLEARPOST_WORKER_SCHEDULE: "*/10 * * * *", CLEARPOST_PLAN: "paid" }))).toEqual([]);
    expect(errorsFor(stagingEnv({ CLEARPOST_WORKER_SCHEDULE: "@daily" })).join()).toContain("five-field cron");
    // The schedule matters for the deploy, not for a running server.
    expect(errorsFor(stagingEnv({ CLEARPOST_WORKER_SCHEDULE: "*/10 * * * *" }), "runtime")).toEqual([]);
  });

  it("keeps staging and production apart", () => {
    expect(errorsFor(stagingEnv({ NEXT_PUBLIC_SUPABASE_URL: `https://${PROD_REF}.supabase.co` })).join()).toContain("points at the PRODUCTION Supabase project");
    expect(errorsFor(prodEnv({ NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING_REF}.supabase.co` })).join()).toContain("is not the production project");
    expect(errorsFor(stagingEnv({ CLEARPOST_PRODUCTION_SUPABASE_REF: undefined })).join()).toContain("CLEARPOST_PRODUCTION_SUPABASE_REF");
    // Until production exists, staging says so explicitly; production can never.
    expect(errorsFor(stagingEnv({ CLEARPOST_PRODUCTION_SUPABASE_REF: "not-created" }))).toEqual([]);
    expect(errorsFor(prodEnv({ CLEARPOST_PRODUCTION_SUPABASE_REF: "not-created" })).join()).toContain("CLEARPOST_PRODUCTION_SUPABASE_REF");
    // A preview deployment can never be production.
    expect(errorsFor(prodEnv({ VERCEL_ENV: "preview" })).join()).toContain("only allowed on the production deployment");
    expect(errorsFor(stagingEnv({ VERCEL_ENV: "preview" }))).toEqual([]);
    expect(errorsFor(stagingEnv({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54521" })).join()).toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect(errorsFor(stagingEnv({ AI_SPEND_CAP_USD: "500", AI_TENANT_SPEND_CAP_USD: "5" })).join()).toContain("50 or less");
  });

  it("checks each setting's shape", () => {
    const one = (over: Record<string, string | undefined>, expected: string) => expect(errorsFor(stagingEnv(over)).join("\n")).toContain(expected);
    one({ CLEARPOST_ENV: "prod" }, "CLEARPOST_ENV");
    one({ NODE_ENV: "development" }, "NODE_ENV");
    const same = `sb_publishable_${"a".repeat(30)}`;
    one({ SUPABASE_SERVICE_ROLE_KEY: same, NEXT_PUBLIC_SUPABASE_ANON_KEY: same }, "not the anon key");
    one({ APP_BASE_URL: "http://staging.example.test" }, "APP_BASE_URL");
    one({ APP_BASE_URL: "https://staging.example.test/app" }, "APP_BASE_URL");
    one({ ENCRYPTION_KEYS: `1:${b64(16)}` }, "ENCRYPTION_KEYS");
    one({ BANK_HASH_KEY: b64(16) }, "BANK_HASH_KEY");
    one({ CRON_SECRET: "x".repeat(20) }, "CRON_SECRET");
    one({ XERO_REDIRECT_URI: "https://other.example.test/api/xero/callback" }, "XERO_REDIRECT_URI");
    one({ XERO_REDIRECT_URI: "http://localhost:3000/api/xero/callback" }, "XERO_REDIRECT_URI");
    one({ XERO_ALLOW_LIVE_POSTING: "true" }, "no longer used");
    one({ XERO_POSTING_ENABLED: "yes" }, "XERO_POSTING_ENABLED");
    one({ AI_PROVIDER: "fixture" }, "AI_PROVIDER must be live");
    one({ AI_TENANT_SPEND_CAP_USD: "30" }, "must not be more than AI_SPEND_CAP_USD");
    one({ USD_GBP_RATE: "" }, "USD_GBP_RATE");
    one({ EMAIL_TRANSPORT: "smtp" }, "EMAIL_TRANSPORT");
    one({ POSTMARK_INBOUND_USER: "postmark" }, "set together");
    one({ POSTMARK_INBOUND_USER: "postmark", POSTMARK_INBOUND_PASSWORD: randomBytes(24).toString("hex") }, "set together");
    one({ RETENTION_MODE: "yes" }, "RETENTION_MODE");
    one({ SENTRY_DSN: "https://abc@o1.ingest.us.sentry.io/1" }, "SENTRY_DSN");
    one({ AI_FIXTURE_INDEX: "x.json" }, "AI_FIXTURE_INDEX");
    const shared = stagingEnv();
    one({ XERO_CLIENT_SECRET: shared.CRON_SECRET, CRON_SECRET: shared.CRON_SECRET }, "Each secret must be different");
    expect(errorsFor(prodEnv({ RETENTION_MODE: undefined })).join()).toContain("RETENTION_MODE must be set explicitly");
    expect(errorsFor(prodEnv({ SENTRY_DSN: undefined })).join()).toContain("SENTRY_DSN must be set in production");
  });

  it("cron helpers", () => {
    expect(isValidCron("*/10 * * * *")).toBe(true);
    expect(isValidCron("0 6 * * *")).toBe(true);
    expect(isValidCron("0 6 * *")).toBe(false);
    expect(runsAtMostDaily("0 6 * * *")).toBe(true);
    expect(runsAtMostDaily("0 6,18 * * *")).toBe(false);
    expect(supabaseRef(`https://${STAGING_REF}.supabase.co`)).toBe(STAGING_REF);
    expect(supabaseRef("https://example.com")).toBeNull();
  });
});

describe("vercel.ts", () => {
  it("keeps the schedule a plain literal: Vercel validates the file without running its code", () => {
    const source = readFileSync("vercel.ts", "utf8");
    expect(source).toContain('crons: [{ path: "/api/worker", schedule: "0 6 * * *" }]');
    expect(source).not.toMatch(/schedule:\s*(process|env|[a-z]+\()/);
  });

  it("London region, the guard before every build, and the daily worker by default", () => {
    expect(vercelConfig.regions).toEqual(["lhr1"]);
    expect(vercelConfig.buildCommand).toBe("node scripts/deploy-guard.mts && next build");
    expect(vercelConfig.crons).toEqual([{ path: "/api/worker", schedule: DAILY_WORKER_SCHEDULE }]);
  });
});

describe("security headers", () => {
  it("a nonce-based policy with no inline or eval scripts on deployments", () => {
    const csp = contentSecurityPolicy({ nonce: "abc123", supabaseUrl: `https://${STAGING_REF}.supabase.co`, dev: false });
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic';");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp).toContain(`connect-src 'self' https://${STAGING_REF}.supabase.co wss://${STAGING_REF}.supabase.co`);
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("object-src 'none'");
    // No form-action: it broke the Connect Xero redirect (see lib/security/headers.ts).
    expect(csp).not.toContain("form-action");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(contentSecurityPolicy({ nonce: "n", supabaseUrl: "http://127.0.0.1:54521", dev: true })).toContain("'unsafe-eval'");
    expect(newNonce()).not.toBe(newNonce());
  });

  it("static headers; HSTS only on deployments", () => {
    const keys = (hsts: boolean) => staticSecurityHeaders({ hsts }).map((h) => h.key);
    expect(keys(true)).toEqual(expect.arrayContaining(["X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy", "Strict-Transport-Security"]));
    expect(keys(false)).not.toContain("Strict-Transport-Security");
  });
});

describe("Xero: demo companies only outside production", () => {
  const api = (isDemo: unknown) => ({ get: async <T,>() => ({ Organisations: [{ IsDemoCompany: isDemo }] }) as T });
  it("refuses a real organisation on staging and in development, allows it in production", async () => {
    expect(await mustRefuseNonDemo(api(false), { CLEARPOST_ENV: "staging" })).toBe(true);
    expect(await mustRefuseNonDemo(api(undefined), { CLEARPOST_ENV: "staging" })).toBe(true);
    expect(await mustRefuseNonDemo(api(false), { NODE_ENV: "development" })).toBe(true);
    expect(await mustRefuseNonDemo(api(true), { CLEARPOST_ENV: "staging" })).toBe(false);
    expect(await mustRefuseNonDemo(api(false), { CLEARPOST_ENV: "production" })).toBe(false);
  });
});

describe("email intake settings (stage C)", () => {
  const inbound = (over: Record<string, string | undefined> = {}) => ({
    POSTMARK_INBOUND_USER: "postmark",
    POSTMARK_INBOUND_PASSWORD: randomBytes(24).toString("hex"),
    INBOUND_EMAIL_DOMAIN: "in-staging.example.test",
    ...over,
  });
  it("staging may leave all three unset, or set all three", () => {
    expect(errorsFor(stagingEnv())).toEqual([]);
    expect(errorsFor(stagingEnv(inbound()))).toEqual([]);
  });
  it("production refuses to deploy without email intake", () => {
    expect(errorsFor(prodEnv())).toEqual([]);
    const missing = errorsFor(prodEnv({ POSTMARK_INBOUND_USER: undefined, POSTMARK_INBOUND_PASSWORD: undefined, INBOUND_EMAIL_DOMAIN: undefined }));
    expect(missing.join()).toContain("Email intake must be set up in production");
  });
  it("keeps staging and production on different inbound subdomains", () => {
    expect(errorsFor(stagingEnv(inbound({ INBOUND_EMAIL_DOMAIN: "in.example.test" }))).join()).toContain('must contain "staging"');
    expect(errorsFor(prodEnv({ INBOUND_EMAIL_DOMAIN: "in-staging.example.test" })).join()).toContain("must not be the staging inbound subdomain");
  });
  it("needs a long, URL-safe password and a plain host name, and never shows a value", () => {
    const short = errorsFor(stagingEnv(inbound({ POSTMARK_INBOUND_PASSWORD: "abc123" })));
    expect(short.join()).toContain("at least 32 random letters and digits");
    const unsafe = "p@ss:word/with+symbols=".repeat(3);
    const bad = errorsFor(stagingEnv(inbound({ POSTMARK_INBOUND_PASSWORD: unsafe })));
    expect(bad.join()).toContain("POSTMARK_INBOUND_PASSWORD");
    expect(bad.join()).not.toContain(unsafe);
    expect(errorsFor(stagingEnv(inbound({ POSTMARK_INBOUND_USER: "user name" }))).join()).toContain("POSTMARK_INBOUND_USER must be");
    expect(errorsFor(stagingEnv(inbound({ INBOUND_EMAIL_DOMAIN: "https://in-staging.example.test/" }))).join()).toContain("plain host name");
    expect(errorsFor(stagingEnv(inbound({ INBOUND_LIMIT_PER_ADDRESS_PER_HOUR: "0" }))).join()).toContain("INBOUND_LIMIT_PER_ADDRESS_PER_HOUR");
  });
  it("the inbound password must differ from every other secret", () => {
    const shared = randomBytes(24).toString("hex");
    expect(errorsFor(stagingEnv(inbound({ CRON_SECRET: shared, POSTMARK_INBOUND_PASSWORD: shared }))).join()).toContain("Each secret must be different");
  });
});

describe("sending email settings (stage D)", () => {
  const sending = (over: Record<string, string | undefined> = {}) => ({
    EMAIL_TRANSPORT: "postmark",
    POSTMARK_SERVER_TOKEN: "00000000-0000-4000-8000-0000000000bb",
    POSTMARK_FROM_ADDRESS: "notifications@getclearpost.co.uk",
    ...over,
  });
  it("staging may keep the outbox, or send through Postmark with a token and a sender", () => {
    expect(errorsFor(stagingEnv())).toEqual([]);
    expect(errorsFor(stagingEnv(sending()))).toEqual([]);
  });
  it("production must send", () => {
    expect(errorsFor(prodEnv({ EMAIL_TRANSPORT: "outbox" })).join()).toContain('EMAIL_TRANSPORT must be "postmark" in production');
  });
  it("postmark needs a real token and a real sender, and never shows the token", () => {
    const token = "not a token!";
    const bad = errorsFor(stagingEnv(sending({ POSTMARK_SERVER_TOKEN: token })));
    expect(bad.join()).toContain("POSTMARK_SERVER_TOKEN must be");
    expect(bad.join()).not.toContain(token);
    expect(errorsFor(stagingEnv(sending({ POSTMARK_FROM_ADDRESS: "Clearpost <n@getclearpost.co.uk>" }))).join()).toContain("POSTMARK_FROM_ADDRESS must be a plain email address");
    expect(errorsFor(stagingEnv(sending({ POSTMARK_FROM_ADDRESS: "n@example.com" }))).join()).toContain("not a reserved test domain");
  });
  it("the server token must differ from every other secret", () => {
    const shared = "00000000-0000-4000-8000-0000000000cc";
    expect(errorsFor(stagingEnv(sending({ POSTMARK_SERVER_TOKEN: shared, XERO_CLIENT_SECRET: shared }))).join()).toContain("Each secret must be different");
  });
});
