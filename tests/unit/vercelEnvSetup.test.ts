import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkDeployConfig } from "@/lib/env/deployConfig";
import { addArgs, fixedValues, generatedSecrets, INBOUND_PROMPTED, inboundWebhookUrl, normaliseBaseUrl, PROMPTED, sendAll, specsFor, type Runner } from "@/lib/env/vercelEnvSetup";

const BASE = "https://clearpost-abc.vercel.app";
// Throwaway values made up in this test, never real settings.
const answers: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: `sb_publishable_${"a".repeat(30)}`,
  SUPABASE_SERVICE_ROLE_KEY: `sb_secret_${"b".repeat(30)}`,
  ANTHROPIC_API_KEY: "anthropic-test-value",
  XERO_CLIENT_ID: "xero-id-test",
  XERO_CLIENT_SECRET: "xero-secret-test-value",
};
const all = () => ({ ...fixedValues(BASE), ...answers, ...generatedSecrets() });

describe("staging variables for Vercel", () => {
  it("the complete set passes the deployment guard as a Preview build", () => {
    const { errors } = checkDeployConfig({ ...all(), NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "preview" }, "build");
    expect(errors).toEqual([]);
  });

  it("covers every setting the guard needs, with nothing prompted twice", () => {
    const names = Object.keys(all());
    expect(new Set(names).size).toBe(names.length);
    for (const p of PROMPTED) expect(names).toContain(p.name);
    expect(names).toEqual(expect.arrayContaining(["ENCRYPTION_KEYS", "BANK_HASH_KEY", "CRON_SECRET", "CLEARPOST_ENV", "APP_BASE_URL", "XERO_REDIRECT_URI"]));
  });

  it("fixed values are staging's: the free plan, daily worker (no schedule variable), demo-only safe", () => {
    const f = fixedValues(BASE);
    expect(f.CLEARPOST_ENV).toBe("staging");
    expect(f.CLEARPOST_PLAN).toBe("free");
    expect(f.XERO_REDIRECT_URI).toBe(`${BASE}/api/xero/callback`);
    expect(f).not.toHaveProperty("CLEARPOST_WORKER_SCHEDULE");
    expect(f.AI_SPEND_CAP_USD).toBe("20");
  });

  it("generated secrets are fresh, 32 bytes, and different from each other", () => {
    const a = generatedSecrets();
    const b = generatedSecrets();
    expect(a.ENCRYPTION_KEYS.startsWith("1:")).toBe(true);
    expect(Buffer.from(a.ENCRYPTION_KEYS.slice(2), "base64")).toHaveLength(32);
    expect(Buffer.from(a.BANK_HASH_KEY, "base64")).toHaveLength(32);
    expect(new Set([a.ENCRYPTION_KEYS.slice(2), a.BANK_HASH_KEY, a.CRON_SECRET]).size).toBe(3);
    expect(a.CRON_SECRET).not.toBe(b.CRON_SECRET);
  });

  it("secrets are sent as Sensitive; plain settings and public values are not", () => {
    const sensitive = Object.fromEntries(specsFor(all()).map((s) => [s.name, s.sensitive]));
    for (const n of ["SUPABASE_SERVICE_ROLE_KEY", "ANTHROPIC_API_KEY", "XERO_CLIENT_SECRET", "ENCRYPTION_KEYS", "BANK_HASH_KEY", "CRON_SECRET"]) expect(sensitive[n], n).toBe(true);
    for (const n of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "CLEARPOST_ENV", "XERO_CLIENT_ID"]) expect(sensitive[n], n).toBe(false);
  });

  it("the address must be https with nothing after the host", () => {
    expect(normaliseBaseUrl(`${BASE}/`)).toBe(BASE);
    expect(normaliseBaseUrl(`  ${BASE}  `)).toBe(BASE);
    for (const bad of ["http://x.vercel.app", "clearpost.vercel.app", `${BASE}/app`, `${BASE}?a=1`, ""]) expect(normaliseBaseUrl(bad), bad).toBeNull();
  });
});

describe("sending", () => {
  it("each variable goes to Production and Preview, and the VALUE never appears in the arguments", () => {
    const values = all();
    const calls: { args: string[]; stdin: string }[] = [];
    const result = sendAll(values, (args, stdin) => {
      calls.push({ args, stdin });
      return { status: 0 };
    });
    expect(result.failed).toBeNull();
    expect(result.set).toHaveLength(Object.keys(values).length);
    for (const c of calls) {
      const name = c.args[2];
      expect(c.stdin).toBe(values[name]);
      expect(c.args.join(" ")).not.toContain(values[name]);
      expect(c.args).toEqual(expect.arrayContaining(["--environment", "production,preview", "--force", "--yes"]));
    }
    expect(addArgs({ name: "X", sensitive: true })).toContain("--sensitive");
    expect(addArgs({ name: "X", sensitive: false })).toContain("--no-sensitive");
  });

  it("stops at the first failure and says which, without the value", () => {
    const values = all();
    let n = 0;
    const run: Runner = () => (++n === 3 ? { status: 1, error: "boom" } : { status: 0 });
    const result = sendAll(values, run);
    expect(result.set).toHaveLength(2);
    expect(result.failed?.why).toBe("boom");
    expect(Object.values(values)).not.toContain(result.failed!.name);
  });

  it("through a real child process: arguments and stdin arrive exactly as intended", () => {
    const dir = mkdtempSync(join(tmpdir(), "vercel-fake-"));
    try {
      const log = join(dir, "log.jsonl");
      const fake = join(dir, "fake-vercel.cjs");
      writeFileSync(fake, `const fs=require("fs");const stdin=fs.readFileSync(0,"utf8");fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({args:process.argv.slice(2),stdin})+"\\n");`);
      const values = { CLEARPOST_ENV: "staging", CRON_SECRET: "line-one-secret" };
      const result = sendAll(values, (args, stdin) => {
        const r = spawnSync(process.execPath, [fake, ...args], { input: stdin, encoding: "utf8" });
        return { status: r.status };
      });
      expect(result.failed).toBeNull();
      const lines = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
      expect(lines).toEqual([
        { args: ["env", "add", "CLEARPOST_ENV", "--environment", "production,preview", "--no-sensitive", "--force", "--yes"], stdin: "staging" },
        { args: ["env", "add", "CRON_SECRET", "--environment", "production,preview", "--sensitive", "--force", "--yes"], stdin: "line-one-secret" },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the script itself", () => {
  it("refuses to run without an interactive terminal, and sends nothing", () => {
    const r = spawnSync(process.execPath, ["scripts/vercel-env-setup.mts"], { encoding: "utf8", input: "", env: { ...process.env, VERCEL_CLI: "node -e process.exit(7)" } });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("needs an interactive terminal");
  });
});

describe("email intake settings (npm run vercel:env:inbound)", () => {
  it("asks for the domain, the user and the password; only the password is hidden and secret", () => {
    expect(INBOUND_PROMPTED.map((p) => [p.name, p.hidden])).toEqual([["INBOUND_EMAIL_DOMAIN", false], ["POSTMARK_INBOUND_USER", false], ["POSTMARK_INBOUND_PASSWORD", true]]);
    expect(specsFor({ POSTMARK_INBOUND_PASSWORD: "x", POSTMARK_INBOUND_USER: "y", INBOUND_EMAIL_DOMAIN: "z" })).toEqual([
      { name: "POSTMARK_INBOUND_PASSWORD", sensitive: true },
      { name: "POSTMARK_INBOUND_USER", sensitive: false },
      { name: "INBOUND_EMAIL_DOMAIN", sensitive: false },
    ]);
  });
  it("shows the webhook URL with the password as a placeholder, never the value", () => {
    expect(inboundWebhookUrl("https://clearpost-abc.vercel.app", "postmark")).toBe("https://postmark:<your webhook password>@clearpost-abc.vercel.app/api/intake/postmark");
  });
});
