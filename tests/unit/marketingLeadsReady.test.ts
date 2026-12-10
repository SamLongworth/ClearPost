// Whether walkthrough requests can be stored (lib/marketing/leadsReady.ts, migration 0038), and that the marketing
// schema stays off the API: the app reaches the table only through public functions.
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { leadLog, scrub } from "@/lib/marketing/leadLog";
import { marketingLeadsReady } from "@/lib/marketing/leadsReady";

const client = (rpc: () => Promise<unknown>) => ({ rpc }) as unknown as SupabaseClient;

describe("marketingLeadsReady", () => {
  it("ok when the probe answers true", async () => {
    expect(await marketingLeadsReady(client(async () => ({ data: true, error: null })))).toEqual({ ok: true });
  });
  it("not ok, with the database's code and message, when the probe fails", async () => {
    const r = await marketingLeadsReady(client(async () => ({ data: null, error: { code: "42P01", message: 'relation "marketing.leads" does not exist' } })));
    expect(r).toEqual({ ok: false, reason: '42P01: relation "marketing.leads" does not exist' });
  });
  it("not ok when the insert function is missing, or the call throws", async () => {
    expect((await marketingLeadsReady(client(async () => ({ data: false, error: null })))).ok).toBe(false);
    expect(await marketingLeadsReady(client(async () => Promise.reject(new Error("fetch failed"))))).toEqual({ ok: false, reason: "fetch failed" });
  });
});

describe("lead log records", () => {
  it("scrub removes email and IP addresses and caps the length", () => {
    expect(scrub("a sam@example.co.uk b 192.0.2.4 c 2001:db8::1:2 d")).toBe("a [email] b [ip] c [ip] d");
    expect(scrub("x".repeat(400))).toHaveLength(300);
  });
  it("never carries a database error's details", () => {
    const r = leadLog("database_insert", 500, { db: { code: "23514", message: "violates check constraint", hint: null, details: "Failing row contains (a@b.co)" } });
    expect(JSON.stringify(r)).not.toContain("Failing row");
    expect(r.db).toEqual({ code: "23514", message: "violates check constraint", hint: null });
  });
});

describe("the marketing schema is not exposed through the API", () => {
  it("supabase/config.jsonc exposes public and graphql_public only", () => {
    const config = readFileSync("supabase/config.jsonc", "utf8");
    const schemas = config.match(/"schemas":\s*\[([^\]]*)\]/)?.[1] ?? "";
    expect(schemas).not.toContain("marketing");
  });
  it("the app reaches leads only through public functions, never .schema(\"marketing\") or the table", () => {
    const route = readFileSync("app/api/marketing/lead/route.ts", "utf8") + readFileSync("lib/marketing/leadsReady.ts", "utf8");
    expect(route).not.toMatch(/\.schema\(\s*["']marketing/);
    expect(route).not.toMatch(/\.from\(\s*["']leads/);
    expect(route).toContain('rpc("marketing_submit_lead"');
  });
});

describe("scrub keeps what is not personal", () => {
  it("leaves clock times and error codes alone", () => {
    expect(scrub("at 10:42:18, code PGRST202 on ::ffff:10.0.0.1")).toBe("at 10:42:18, code PGRST202 on [ip]");
  });
});
