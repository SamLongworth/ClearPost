// Role checks are allow-lists: a role the app does not know is refused everywhere, before anything acts.
// The routes and actions are the real handlers; their dependencies are replaced by recorders, so each test
// proves the refusal happens before a service-role client, a user client, a job or a rate check is touched.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const used = { service: 0, user: 0, jobs: 0, rate: 0 };
let role: unknown = "viewer";
let membershipRole: unknown = "viewer";
let assurance = { currentLevel: "aal1", nextLevel: "aal1" };

vi.mock("@/lib/tenancy/context", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/tenancy/context")>();
  return {
    ...real,
    getShellContext: vi.fn(async () => ({ user: { id: "u1", email: "u@example.test", name: "U" }, tenant: { id: "t1", name: "T", slug: "t", isSample: false }, role, aal2: true, xero: null, modules: ["ap"] })),
  };
});
vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: () => {
    used.service++;
    throw new Error("service role used");
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    used.user++;
    // Only the shell-context test below gets this far; it needs a session and memberships.
    return {
      auth: {
        getUser: async () => ({ data: { user: { id: "u1", email: "u@example.test", user_metadata: {} } } }),
        mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: assurance }) },
      },
      from: () => ({
        select: () => ({
          eq: async () => ({ data: [{ role: membershipRole, tenants: { id: "t1", name: "T", slug: "t", is_sample: false } }] }),
        }),
      }),
    };
  },
}));
vi.mock("@/lib/jobs/queue", () => ({
  enqueueJob: async () => void used.jobs++,
  runWorker: async () => void used.jobs++,
}));
vi.mock("@/lib/intake/rateLimit", () => ({ checkUploadRate: async () => void used.rate++ }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

import { canWrite, isAdmin, isStaffRole, requiresSecondFactor, STAFF_ROLES } from "@/lib/auth/roles";

const UNKNOWN: unknown[] = ["budget_holder", "owner", "ADMIN", "Approver", " admin", "", null, undefined, 1];

function post(path: string, body: unknown) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { origin: "http://localhost:3000", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
const nothingUsed = () => expect(used).toEqual({ service: 0, user: 0, jobs: 0, rate: 0 });

beforeEach(() => {
  used.service = used.user = used.jobs = used.rate = 0;
});

describe("the role helpers are allow-lists", () => {
  it("only the three AP roles are staff", () => {
    expect([...STAFF_ROLES]).toEqual(["admin", "approver", "viewer"]);
    for (const r of STAFF_ROLES) expect(isStaffRole(r)).toBe(true);
    for (const r of UNKNOWN) expect(isStaffRole(r), String(r)).toBe(false);
  });

  it("only admins and approvers can write; only admins are admins", () => {
    expect(canWrite("admin") && canWrite("approver")).toBe(true);
    expect(canWrite("viewer")).toBe(false);
    expect(isAdmin("admin")).toBe(true);
    expect(isAdmin("approver") || isAdmin("viewer")).toBe(false);
    for (const r of UNKNOWN) {
      expect(canWrite(r), String(r)).toBe(false);
      expect(isAdmin(r), String(r)).toBe(false);
    }
  });

  it("every role, known or not, needs two-step verification", () => {
    for (const r of [...STAFF_ROLES, ...UNKNOWN]) expect(requiresSecondFactor(r), String(r)).toBe(true);
  });
});

describe("routes that act with the service role refuse an unknown role first", () => {
  const files = { files: [{ name: "invoice.pdf", type: "application/pdf", size: 20_000 }] };

  it("upload start: refused, and no upload URL, rate check or service role", async () => {
    const { POST } = await import("@/app/api/invoices/upload/start/route");
    for (const r of [...UNKNOWN, "viewer"]) {
      role = r;
      const res = await POST(post("/api/invoices/upload/start", files));
      expect(res.status, String(r)).toBe(403);
      expect(await res.json()).toEqual({ error: "Only admins and approvers can upload invoices." });
    }
    nothingUsed();
    // Control: an approver gets past the role check (and reaches the service role, which the recorder stops).
    role = "approver";
    await expect(POST(post("/api/invoices/upload/start", files))).rejects.toThrow("service role used");
  });

  it("upload complete: refused before anything is created", async () => {
    const { POST } = await import("@/app/api/invoices/upload/complete/route");
    for (const r of [...UNKNOWN, "viewer"]) {
      role = r;
      const res = await POST(post("/api/invoices/upload/complete", { invoiceId: "3f6c1a52-8d4e-4b7a-9c21-5e0f7d8a9b10", name: "invoice.pdf" }));
      expect(res.status, String(r)).toBe(403);
    }
    nothingUsed();
  });

  it("Xero sync now: refused, and no sync is queued", async () => {
    const { POST } = await import("@/app/api/xero/sync/route");
    for (const r of [...UNKNOWN, "viewer"]) {
      role = r;
      const res = await POST(post("/api/xero/sync", {}));
      expect(res.headers.get("location"), String(r)).toBe("http://localhost:3000/connections/xero?status=forbidden");
    }
    nothingUsed();
    role = "admin";
    await expect(POST(post("/api/xero/sync", {}))).rejects.toThrow("service role used");
  });
});

describe("server actions refuse an unknown role first", () => {
  it("changing coding", async () => {
    const { saveCoding } = await import("@/modules/ap/actions");
    const form = new FormData();
    form.set("invoiceId", "3f6c1a52-8d4e-4b7a-9c21-5e0f7d8a9b10");
    form.set("nominal", "5010");
    for (const r of [...UNKNOWN, "viewer"]) {
      role = r;
      expect(await saveCoding({}, form), String(r)).toEqual({ error: "Only admins and approvers can change coding." });
    }
    nothingUsed();
  });

  it("acknowledging an emailed-invoice alert", async () => {
    const { acknowledgeInboundAlert } = await import("@/modules/ap/inboundActions");
    const form = new FormData();
    form.set("id", "3f6c1a52-8d4e-4b7a-9c21-5e0f7d8a9b10");
    for (const r of [...UNKNOWN, "viewer"]) {
      role = r;
      await acknowledgeInboundAlert(form);
    }
    nothingUsed();
  });
});

describe("the shell never admits an unknown role", () => {
  it("a membership with a role the app does not know is sent to /no-access, never treated as an AP role", async () => {
    const { getShellContext } = await vi.importActual<typeof import("@/lib/tenancy/context")>("@/lib/tenancy/context");
    for (const r of ["owner", "ADMIN", "", null]) {
      membershipRole = r;
      await expect(getShellContext(), String(r)).rejects.toThrow("redirect:/no-access");
    }
  });

  it("a budget holder is sent to the portal, never into the AP app", async () => {
    const { getShellContext } = await vi.importActual<typeof import("@/lib/tenancy/context")>("@/lib/tenancy/context");
    membershipRole = "budget_holder";
    await expect(getShellContext()).rejects.toThrow("redirect:/portal");
  });

  it("a known role without a second factor in this session is sent to /mfa, whatever Xero or Supabase says is next", async () => {
    const { getShellContext } = await vi.importActual<typeof import("@/lib/tenancy/context")>("@/lib/tenancy/context");
    for (const r of ["admin", "approver", "viewer"]) {
      membershipRole = r;
      assurance = { currentLevel: "aal1", nextLevel: "aal1" };
      await expect(getShellContext(), r).rejects.toThrow("redirect:/mfa");
    }
  });
});

describe("stored files are only ever an invoice's own", () => {
  it("ownFilePath accepts exactly <tenant>/<invoice>", async () => {
    const { ownFilePath, isInvoicePathShape } = await import("@/lib/storage/invoices");
    const t = "11111111-1111-4111-8111-111111111111";
    const i = "22222222-2222-4222-8222-222222222222";
    expect(ownFilePath(t, i, `${t}/${i}`)).toBe(true);
    for (const p of [`${t}/33333333-3333-4333-8333-333333333333`, `44444444-4444-4444-8444-444444444444/${i}`, `${t}/${i}/x`, `../${t}/${i}`, "", null, undefined]) {
      expect(ownFilePath(t, i, p), String(p)).toBe(false);
    }
    expect(isInvoicePathShape(`${t}/${i}`)).toBe(true);
    for (const p of [`${t}/${i}/../x`, "a/b", `${t}`, null]) expect(isInvoicePathShape(p), String(p)).toBe(false);
  });
});
