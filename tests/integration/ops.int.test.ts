/*
  Integration test (stage F): operator alerts and the worker heartbeat against the LOCAL database, with a fake
  Postmark (nothing here calls Postmark).
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { recordHeartbeat, workerIsFresh } from "@/lib/ops/heartbeat";
import { runOpsChecks, type OpsDeps } from "@/modules/ops/alerts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

describe("operator alerts", () => {
  it("a stopped job is emailed to the operator once, however often the checks run", async () => {
    const tenant = randomUUID();
    expect((await service.from("tenants").insert({ id: tenant, name: "Ops Test Ltd", slug: `int-ops-${tenant.slice(0, 8)}` })).error).toBeNull();
    expect((await service.from("module_entitlements").insert({ tenant_id: tenant, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
    // A job that "stops" a year from now: always later than any earlier run's, so its alert key is new for this run.
    const finished = new Date(Date.now() + 365 * 86_400_000).toISOString();
    expect((await service.from("jobs").insert({ tenant_id: tenant, type: "invoice.post", payload: {}, idempotency_key: `ops-test:${tenant}`, status: "dead", attempts: 5, finished_at: finished })).error).toBeNull();

    const sent: { to: string; subject: string; body: string }[] = [];
    const fake = (async (_url: string | URL | Request, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body));
      sent.push({ to: b.To, subject: b.Subject, body: b.TextBody });
      return new Response(JSON.stringify({ ErrorCode: 0, MessageID: `pm-${sent.length}` }), { status: 200 });
    }) as typeof fetch;
    const deps: OpsDeps = {
      now: () => new Date(new Date(finished).getTime() + 60_000),
      operatorEmail: "operator@clearpost-int.co.uk",
      postmark: { token: "00000000-0000-4000-8000-00000000beef", from: "Clearpost <notifications@clearpost-int.co.uk>", stream: "outbound" },
      staleMinutes: 10_000,
      fetchImpl: fake,
      env: { AI_SPEND_CAP_USD: "1000", AI_TENANT_SPEND_CAP_USD: "1000" },
    };
    const first = await runOpsChecks(service, deps);
    const dead = first.find((r) => r.key.startsWith("dead_jobs:"));
    expect(dead?.state).toBe("sent");
    expect(sent.find((m) => m.subject.includes("background job"))?.to).toBe("operator@clearpost-int.co.uk");
    const again = await runOpsChecks(service, deps);
    expect(again.find((r) => r.key === dead!.key)).toBeUndefined(); // never twice
    const { data } = await service.from("ops_alerts").select("kind, state").eq("key", dead!.key).single();
    expect(data).toEqual({ kind: "dead_jobs", state: "sent" });
  });

  it("without Postmark or an address, alerts are logged, not emailed", async () => {
    const r = await runOpsChecks(service, { now: () => new Date(Date.now() + 3 * 86_400_000), operatorEmail: null, postmark: null, staleMinutes: 10_000, env: {} });
    expect(r.every((x) => x.state === "logged")).toBe(true);
  });
});

describe("the worker heartbeat", () => {
  it("is fresh after a run, and stale once the schedule has been missed", async () => {
    const now = new Date();
    await recordHeartbeat(service, now);
    expect(await workerIsFresh(service, now, { CLEARPOST_ENV: "production" })).toBe(true);
    expect(await workerIsFresh(service, new Date(now.getTime() + 31 * 60_000), { CLEARPOST_ENV: "production" })).toBe(false);
    expect(await workerIsFresh(service, new Date(now.getTime() + 31 * 60_000), { CLEARPOST_ENV: "staging" })).toBe(true);
  });
});
