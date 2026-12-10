/*
  The uptime check (/api/health): public, no data in the answer, never cached. On a developer machine only the
  database is checked; on a deployment the settings too (by name, never shown).
*/
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";

describe("/api/health", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("answers ok, with nothing else in the body, and is never cached", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("on a deployment with incomplete settings: 503, naming only the part that failed", async () => {
    vi.stubEnv("CLEARPOST_ENV", "staging");
    const res = await GET();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ status: "unavailable", failed: ["settings"] });
  });

  it("with the marketing site published, also checks walkthrough requests can be stored (migration 0038)", async () => {
    vi.stubEnv("MARKETING_PUBLISHED", "true");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
