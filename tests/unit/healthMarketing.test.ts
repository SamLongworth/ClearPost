// /api/health with the marketing site published: "marketing leads" fails when walkthrough requests cannot be
// stored, with the reason only in the server log. The database is a stand-in here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const probe = vi.fn();
vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: () => ({
    from: () => ({ select: () => ({ limit: async () => ({ error: null }) }) }),
    rpc: probe,
  }),
}));

describe("/api/health and marketing leads", () => {
  let error: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    probe.mockReset();
    error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    error.mockRestore();
  });

  it("not published: the leads are not checked", async () => {
    vi.stubEnv("MARKETING_PUBLISHED", "false");
    const { GET } = await import("@/app/api/health/route");
    expect((await GET()).status).toBe(200);
    expect(probe).not.toHaveBeenCalled();
  });

  it("published and the table reachable: ok", async () => {
    vi.stubEnv("MARKETING_PUBLISHED", "true");
    probe.mockResolvedValue({ data: true, error: null });
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(probe).toHaveBeenCalledWith("marketing_leads_ready");
  });

  it("published and the table unreachable: 503 naming \"marketing leads\", the reason in the log only", async () => {
    vi.stubEnv("MARKETING_PUBLISHED", "true");
    probe.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function public.marketing_leads_ready" } });
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ status: "unavailable", failed: ["marketing leads"] });
    expect(JSON.stringify(body)).not.toContain("PGRST202");
    expect(error.mock.calls.map((c: unknown[]) => String(c[0])).join("\n")).toContain("marketing leads unavailable: PGRST202: Could not find the function");
  });
});
