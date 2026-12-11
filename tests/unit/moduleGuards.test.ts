// Every accounts payable page, server action and API route checks the module (lib/tenancy/entitlements.ts), and
// every page in the shell is classified: inside the accounts payable route group, or organisation-wide. A new
// page, action or route that forgets fails here. The database refuses the data regardless (migration 0048).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(root, dir))) {
    const p = `${dir}/${name}`;
    if (statSync(join(root, p)).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
/** The body of each exported async function (up to the next one). */
function exportedFunctions(src: string): { name: string; body: string }[] {
  const parts = src.split(/(?=^export (?:default )?async function )/m).filter((p) => p.startsWith("export"));
  return parts.map((p) => ({ name: p.match(/function (\w+)/)?.[1] ?? "?", body: p }));
}

describe("accounts payable pages", () => {
  const pages = walk("app/(shell)/(ap)").filter((p) => p.endsWith("/page.tsx"));
  it("there are some (the route group exists)", () => expect(pages.length).toBeGreaterThanOrEqual(8));
  it.each(pages)("%s calls requireModule(\"ap\")", (p) => expect(read(p)).toContain('requireModule("ap")'));
  it("the route group's layout checks too", () => expect(read("app/(shell)/(ap)/layout.tsx")).toContain('requireModule("ap")'));
});

describe("accounts payable pages outside the app frame", () => {
  // Review Tier 3: the printable audit trail was missed because only app/(shell) was scanned.
  const PRINT = walk("app/print").filter((p) => p.endsWith("/page.tsx"));
  it("there are some", () => expect(PRINT.length).toBeGreaterThanOrEqual(1));
  it.each(PRINT)("%s calls requireModule(\"ap\")", (p) => expect(read(p)).toContain('requireModule("ap")'));
  it("every page outside app/(shell) is classified", () => {
    const pages = walk("app").filter((p) => p.endsWith("/page.tsx") && !p.startsWith("app/(shell)/") && !p.startsWith("app/print/"));
    const PUBLIC_OR_OWN_GUARD = pages.filter((p) => /^app\/\((auth|marketing)\)\//.test(p) || /^app\/(no-access|no-modules|dev|portal)\//.test(p));
    expect(pages.sort()).toEqual(PUBLIC_OR_OWN_GUARD.sort());
  });
  it("the portal pages go through the portal context, which requires accounts payable", () => {
    for (const p of walk("app/portal").filter((f) => f.endsWith("/page.tsx"))) expect(read(p)).toContain("getPortalContext()");
  });
});

describe("the shell outside the route group is organisation-wide only", () => {
  const ORG_PAGES = [
    "app/(shell)/page.tsx", // the home screen
    "app/(shell)/activity/page.tsx", // the audit trail (the database hides invoice entries without the module)
    "app/(shell)/connections/xero/page.tsx",
    "app/(shell)/settings/page.tsx",
    "app/(shell)/settings/notifications/page.tsx",
    "app/(shell)/settings/organisation/page.tsx",
    "app/(shell)/settings/team/page.tsx",
  ];
  it("every page outside (ap) is on the reviewed organisation-wide list", () => {
    const pages = walk("app/(shell)").filter((p) => p.endsWith("/page.tsx") && !p.startsWith("app/(shell)/(ap)/"));
    expect(pages.sort()).toEqual([...ORG_PAGES].sort());
  });
});

describe("accounts payable server actions", () => {
  const FILES = ["modules/ap/actions.ts", "modules/ap/decisionActions.ts", "modules/ap/inboundActions.ts", "modules/approvals/actions.ts", "modules/settings/intakeActions.ts"];
  const cases = FILES.flatMap((f) => exportedFunctions(read(f)).map((fn) => [`${f}: ${fn.name}`, fn.body] as const));
  it("there are some", () => expect(cases.length).toBeGreaterThanOrEqual(10));
  it.each(cases)("%s calls requireModule(\"ap\")", (_name, body) => expect(body).toContain('requireModule("ap")'));
  it("the portal's actions go through the portal context, which requires accounts payable", () => {
    expect(read("app/portal/actions.ts")).toContain("getPortalContext()");
    expect(read("lib/tenancy/portalContext.ts")).toMatch(/has_module", \{ p_tenant: holder\.tenant!\.id, p_module: "ap" \}/);
  });
  it("every server action file is classified", () => {
    const all = [...walk("modules"), ...walk("app")].filter((p) => /\.(ts|tsx)$/.test(p) && read(p).trimStart().startsWith('"use server"'));
    const ORG = ["app/(auth)/actions.ts", "app/(auth)/invitationActions.ts", "app/portal/actions.ts", "modules/notifications/actions.ts", "modules/settings/actions.ts", "modules/team/actions.ts"];
    expect(all.sort()).toEqual([...FILES, ...ORG].sort());
  });
});

describe("accounts payable API routes", () => {
  const GUARDED = ["app/api/invoices/upload/start/route.ts", "app/api/invoices/upload/complete/route.ts", "app/api/invoices/[id]/audit/route.ts", "app/api/xero/sync/route.ts"];
  it.each(GUARDED)("%s refuses without the module (requireModuleApi(\"ap\"), 403)", (p) => {
    for (const fn of exportedFunctions(read(p))) expect(fn.body).toContain('requireModuleApi("ap")');
  });
  it("the invoice file checks has_module before fetching with the service key", () => expect(read("app/api/invoices/[id]/file/route.ts")).toContain('rpc("has_module"'));
  it("the portal document goes through portal_document_path, which the database refuses without the module", () =>
    expect(read("app/api/portal/[id]/document/route.ts")).toContain('rpc("portal_document_path"'));
  it("every API route is classified", () => {
    const routes = walk("app/api").filter((p) => p.endsWith("/route.ts"));
    const ORG_OR_SERVER = [
      "app/api/health/route.ts", "app/api/intake/postmark/route.ts", "app/api/marketing/lead/route.ts", "app/api/worker/route.ts",
      "app/api/xero/callback/route.ts", "app/api/xero/connect/route.ts", "app/api/xero/disconnect/route.ts",
      "app/api/invoices/[id]/file/route.ts", "app/api/portal/[id]/document/route.ts",
    ];
    expect(routes.sort()).toEqual([...GUARDED, ...ORG_OR_SERVER].sort());
  });
});

describe("server code with the service key", () => {
  it("email intake and the undelivered-email check ask tenant_has_module", () => {
    expect(read("lib/inbound/supabaseDeps.ts")).toContain('tenantHasModule(service, data[0].id as string, "ap")');
    expect(read("lib/inbound/reconcile.ts")).toContain('tenantHasModule(service, tenant.id as string, "ap")');
  });
  it("the worker ends expired entitlements each run (job holding is in the database's claim_jobs)", () =>
    expect(read("app/api/worker/route.ts")).toContain('rpc("end_expired_entitlements")'));
});
