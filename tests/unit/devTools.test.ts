// /dev/outbox is unreachable outside development, by two independent guards (lib/devTools.ts): the proxy
// answers 404 for /dev/* before any session work, and the page calls notFound() before touching the database.
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls = { session: 0, service: 0 };
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => {
    calls.session++;
    return { auth: { getUser: async () => ({ data: { user: null } }) } };
  },
}));
vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: () => {
    calls.service++;
    return { from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: [] }) }) }) }) };
  },
}));
const shell = { calls: 0 };
vi.mock("@/lib/tenancy/context", () => ({
  getShellContext: async () => {
    shell.calls++;
    return { role: "admin" };
  },
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { devToolsEnabled, isDevToolPath } from "@/lib/devTools";
import OutboxPage from "@/app/dev/outbox/page";
import { proxy } from "@/proxy";

const req = (path: string) => new NextRequest(`http://localhost:3000${path}`);

afterEach(() => {
  vi.unstubAllEnvs();
  calls.session = calls.service = 0;
});

describe("the rule", () => {
  it("only next dev (NODE_ENV=development) enables the development tools", () => {
    expect(devToolsEnabled({ NODE_ENV: "development" })).toBe(true);
    for (const v of ["production", "test", "", undefined, "Development", "dev"]) expect(devToolsEnabled({ NODE_ENV: v }), String(v)).toBe(false);
  });
  it("covers the whole /dev path, and only it", () => {
    for (const p of ["/dev", "/dev/", "/dev/outbox", "/dev/outbox/x"]) expect(isDevToolPath(p), p).toBe(true);
    for (const p of ["/developer", "/review-queue", "/portal/dev", "/"]) expect(isDevToolPath(p), p).toBe(false);
  });
});

describe("the proxy", () => {
  it.each(["production", "test"])("NODE_ENV=%s: /dev/outbox is 404 before any session work", async (env) => {
    vi.stubEnv("NODE_ENV", env);
    for (const p of ["/dev/outbox", "/dev", "/dev/anything"]) {
      const res = await proxy(req(p));
      expect(res.status, p).toBe(404);
    }
    expect(calls.session).toBe(0);
  });

  it("development: /dev/outbox is a normal page (signed-out visitors still go to /login)", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const res = await proxy(req("/dev/outbox"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/login");
    expect(calls.session).toBe(1);
  });
});

describe("the page", () => {
  it.each(["production", "test"])("NODE_ENV=%s: not found, without touching the database", async (env) => {
    vi.stubEnv("NODE_ENV", env);
    await expect(OutboxPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(calls.service).toBe(0);
  });

  it("development: it checks the visitor is AP staff (budget holders go to the portal), then reads the outbox", async () => {
    vi.stubEnv("NODE_ENV", "development");
    shell.calls = 0;
    await OutboxPage();
    expect(shell.calls).toBe(1);
    expect(calls.service).toBe(1);
  });
});
