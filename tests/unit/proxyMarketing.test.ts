// The landing page is served at / for signed-out visitors by a rewrite in proxy.ts. These tests prove the rewrite
// is the only change: the marketing routes are public, signed-in users still get the app home, and every app route
// still sends a signed-out visitor to /login.
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const session: { user: { id: string } | null } = { user: null };
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: session.user } }) } }),
}));

import { proxy } from "@/proxy";

const req = (path: string) => new NextRequest(`http://localhost:3000${path}`);
afterEach(() => {
  session.user = null;
});

const PROTECTED = ["/review-queue", "/review-queue/abc", "/suppliers", "/activity", "/settings", "/portal", "/portal/abc", "/connections/xero", "/api/xero/connect", "/api/xero/callback", "/mfa", "/welcome", "/no-access", "/landing"];
const PUBLIC = ["/login", "/privacy", "/api/marketing/lead", "/robots.txt", "/sitemap.xml", "/api/health"];

describe("signed out", () => {
  it("/ is rewritten to the marketing page, and the URL does not change", async () => {
    const res = await proxy(req("/"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-rewrite")).toBe("http://localhost:3000/landing");
    expect(res.headers.get("location")).toBeNull();
  });
  it("the rewrite carries the Content Security Policy", async () => {
    const res = await proxy(req("/"));
    expect(res.headers.get("content-security-policy")).toContain("nonce-");
  });
  it.each(PROTECTED)("%s still redirects to /login", async (p) => {
    const res = await proxy(req(p));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/login");
  });
  it.each(PUBLIC)("%s is public", async (p) => {
    const res = await proxy(req(p));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });
});

describe("signed in", () => {
  it("/ is the app home, not the marketing page", async () => {
    session.user = { id: "u1" };
    const res = await proxy(req("/"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });
  it("/login still redirects to /", async () => {
    session.user = { id: "u1" };
    const res = await proxy(req("/login"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/");
  });
});
