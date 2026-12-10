/*
  Regression: a lookup by a long list of ids. One request with ~225 uuids is refused by the local stack
  (HTTP 414), which once silently emptied the review queue's department labels. selectInChunks batches them.
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { IN_CHUNK, selectInChunks } from "@/lib/supabase/inChunks";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

describe("selectInChunks", () => {
  it("one request with 450 ids is refused; in batches it works and finds the rows", async () => {
    const T = randomUUID();
    expect((await service.from("tenants").insert({ id: T, name: "In chunks", slug: `int-chunks-${T.slice(0, 8)}` })).error).toBeNull();
    expect((await service.from("module_entitlements").insert({ tenant_id: T, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
    const real = [randomUUID(), randomUUID(), randomUUID()];
    expect((await service.from("invoices").insert(real.map((id) => ({ id, tenant_id: T, source: "upload" })))).error).toBeNull();
    const ids = [...Array.from({ length: 447 }, () => randomUUID()), ...real];

    const single = await service.from("invoices").select("id").in("id", ids);
    expect(single.error).not.toBeNull(); // the failure this guards against

    let calls = 0;
    const rows = await selectInChunks<{ id: string }>([...ids, real[0]], "invoices", (batch) => {
      calls++;
      expect(batch.length).toBeLessThanOrEqual(IN_CHUNK);
      return service.from("invoices").select("id").eq("tenant_id", T).in("id", batch);
    });
    expect(calls).toBe(Math.ceil(450 / IN_CHUNK)); // duplicates removed first
    expect(rows.map((r) => r.id).sort()).toEqual([...real].sort());
  });

  it("throws on an error instead of returning nothing", async () => {
    await expect(selectInChunks(["x"], "invoices", () => service.from("invoices").select("id").in("id", ["not-a-uuid"]))).rejects.toThrow("Could not load invoices");
  });
});
