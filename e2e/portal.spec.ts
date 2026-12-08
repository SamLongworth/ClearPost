import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { aal2Client, nextCode, readEnrolmentKey, signIn } from "./support/auth";
import { BASE_URL, OUT, localSupabase, runQueuedJobs } from "./support/env";
import { E2E_ADMIN } from "./support/globalSetup";
import { designOffenders } from "./support/design";

// The department approval journey, end to end: an admin invites a budget holder; the invitation arrives in
// the outbox; AP sends two invoices for approval; the budget holder, on a phone-sized screen, accepts the
// invitation, sets a password, enrols in two-step verification, sees only their invoices, tries other
// invoices and pages, and decides. Synthetic data only.

const OTHER_CO = "00000000-0000-4000-8000-000000000002";
type Run = { portalId1: string; portalNumber1: string; portalId2: string; portalNumber2: string; hiddenId: string; hiddenNumber: string; hiddenRequestId: string };

async function noSideScroll(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function outboxBody(page: Page, subject: string, to: string): Promise<string> {
  await page.goto("/dev/outbox");
  const item = page.getByRole("listitem", { name: subject }).filter({ hasText: `To ${to}` }).first();
  await expect(item).toBeVisible();
  return item.locator("pre").innerText();
}

test("department approval: from invitation to decision, and nothing else visible", async ({ page, browser }) => {
  test.setTimeout(360_000);
  const run = JSON.parse(readFileSync(join(OUT, "run.json"), "utf8")) as Run;
  const holderEmail = `e2e-holder-${Date.now()}@example.test`;
  const service = createClient(localSupabase().url, localSupabase().serviceKey, { auth: { persistSession: false } });

  // ------------------------------------------------------------------ the admin invites a budget holder
  await signIn(page, E2E_ADMIN);
  await page.goto("/settings/budget-holders");
  const invite = page.getByRole("form", { name: "Invite a budget holder" });
  await invite.getByLabel("Name").fill("Casey Budget");
  await invite.getByLabel("Email address").fill(holderEmail);
  await invite.getByLabel("Department").fill("Marketing");
  await invite.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("status").filter({ hasText: `Invitation sent to ${holderEmail}.` })).toBeVisible();

  // The invitation, as recorded in the outbox: the organisation's name and the one-time link only.
  const invitation = await outboxBody(page, "You have been invited to approve invoices for Other Co Ltd", holderEmail);
  const link = invitation.match(/http:\/\/localhost:\d+\/auth\/accept\?token_hash=[0-9a-f]+&type=invite/)?.[0];
  expect(link, "invitation link").toBeTruthy();
  expect(invitation).toContain("Other Co Ltd has invited you to approve invoices in Clearpost.");

  // ------------------------------------------------------------------ AP sends two invoices for approval
  // ("Send for approval" on the invoice screen comes in stage 4; the database function is the same.)
  const { data: users } = await service.auth.admin.listUsers({ perPage: 1000 });
  const holderId = users.users.find((u) => u.email === holderEmail)!.id;
  const { data: dept } = await service.from("departments").select("id").eq("tenant_id", OTHER_CO).eq("name", "Marketing").single();
  const ap = await aal2Client(E2E_ADMIN);
  const r1 = await ap.rpc("request_department_approval", { p_invoice: run.portalId1, p_assignee: holderId, p_department: dept!.id, p_note: "Over the usual event budget" });
  const r2 = await ap.rpc("request_department_approval", { p_invoice: run.portalId2, p_assignee: holderId, p_department: dept!.id, p_note: null });
  expect(r1.error, r1.error?.message).toBeNull();
  expect(r2.error, r2.error?.message).toBeNull();
  const req1 = r1.data as string;
  const req2 = r2.data as string;

  // The worker sends the request emails; they hold exactly the number, the supplier and a portal link.
  await runQueuedJobs();
  await expect
    .poll(async () => (await service.from("email_outbox").select("id").eq("request_id", req1).eq("template", "approval_requested")).data?.length ?? 0, { timeout: 60_000 })
    .toBe(1);
  const requestEmail = await outboxBody(page, `Approval requested: invoice ${run.portalNumber1} from Larkfield Test Services Ltd`, holderEmail);
  expect(requestEmail).toContain(`Invoice: ${run.portalNumber1}\nSupplier: Larkfield Test Services Ltd`);
  expect(requestEmail).toContain(`${BASE_URL}/portal/${req1}`);
  expect(requestEmail).not.toMatch(/1,250|1250|1,500|1500|250\.00|ending|Over the usual/);

  // ------------------------------------------------------------------ the budget holder, on a phone
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const bh = await phone.newPage();
  const acceptPath = link!.replace(/^http:\/\/localhost:\d+/, "");
  // Opening the link uses nothing up (a mail scanner may open it first): it can be opened twice.
  await bh.goto(acceptPath);
  await bh.goto(acceptPath);
  await expect(bh.getByRole("heading", { name: "Approve invoices in Clearpost" })).toBeVisible();
  await noSideScroll(bh);
  await bh.getByRole("button", { name: "Accept invitation" }).click();

  await bh.waitForURL(/\/welcome$/);
  await bh.getByLabel("New password").fill("portal-e2e-password-1");
  await bh.getByLabel("Confirm password").fill("portal-e2e-password-1");
  await bh.getByRole("button", { name: "Set password and continue" }).click();

  // Two-step verification at first sign-in, before anything else.
  await bh.waitForURL(/\/mfa$/);
  await bh.getByRole("button", { name: "Set up authenticator app" }).click();
  await readEnrolmentKey(bh, holderEmail);
  await bh.getByLabel("Verification code").fill(await nextCode(holderEmail));
  await bh.getByRole("button", { name: "Verify" }).click();
  await bh.waitForURL(/\/portal$/);

  // The used invitation link is gone from the outbox.
  const { data: inv } = await service.from("email_outbox").select("link, body_text, link_cleared").eq("to_address", holderEmail).eq("template", "budget_holder_invitation").single();
  expect(inv).toMatchObject({ link: null, link_cleared: true });
  expect(inv!.body_text).not.toContain("token_hash");

  // ------------------------------------------------------------------ only their invoices
  const waiting = bh.getByRole("region", { name: "Waiting for you" });
  await expect(waiting).toContainText(run.portalNumber1);
  await expect(waiting).toContainText(run.portalNumber2);
  await expect(bh.locator("body")).not.toContainText(run.hiddenNumber);
  await noSideScroll(bh);

  await waiting.getByRole("link").filter({ hasText: run.portalNumber1 }).click();
  await bh.waitForURL(new RegExp(`/portal/${req1}$`));
  await expect(bh.getByRole("heading", { name: "Larkfield Test Services Ltd" })).toBeVisible();
  await expect(bh.getByText("Waiting for you")).toBeVisible();
  // The portal's black header carries the white Clearpost wordmark.
  await expect(bh.locator("header").getByRole("img", { name: "Clearpost" })).toHaveAttribute("src", "/brand/clearpost-wordmark-white.svg");
  if (process.env.BRAND_SHOTS) await bh.screenshot({ path: `${process.env.BRAND_SHOTS}/portal.png`, clip: { x: 0, y: 0, width: 1280, height: 200 } });
  expect(await designOffenders(bh), "portal invoice: no shadows, gradients or rounded pills").toEqual([]);
  await expect(bh.getByRole("region", { name: "Note from the accounts team" })).toContainText("Over the usual event budget");
  const details = bh.getByRole("region", { name: "Details" });
  await expect(details).toContainText("Net");
  await expect(details).toContainText("£1,250.00");
  await expect(details).toContainText("£1,500.00");
  await expect(bh.getByRole("region", { name: "Lines" })).toContainText("Event stand hire");
  await expect(bh.getByRole("region", { name: "Lines" })).toContainText("2 × £10.00");
  const checks = bh.getByRole("region", { name: "Checks" });
  await expect(checks.getByRole("listitem").filter({ hasText: "Bank details match" })).toContainText("Failed");
  await expect(checks.getByRole("listitem").filter({ hasText: "Not a duplicate" })).toContainText("Passed");
  await expect(checks).not.toContainText("differ from the account on file"); // the result only, never the reason
  await expect(bh.getByRole("link", { name: "Open the document" })).toBeVisible();
  await noSideScroll(bh);
  await bh.screenshot({ path: join(OUT, "portal-invoice-390.png"), fullPage: true });

  // The document comes from our own route, access-checked; no storage link reaches the browser.
  const doc = await bh.request.get(`/api/portal/${req1}/document`);
  expect(doc.status()).toBe(200);
  expect(doc.headers()["content-type"]).toBe("application/pdf");
  expect(doc.headers()["cache-control"]).toContain("no-store");
  expect(await bh.content()).not.toMatch(/storage\/v1|supabase|token=/i);

  // ------------------------------------------------------------------ trying other invoices and pages
  for (const path of ["/", "/review-queue", `/review-queue/${run.portalId1}`, `/review-queue/${run.hiddenId}`, "/suppliers", "/activity", "/settings", "/settings/budget-holders", "/settings/errors", "/connections/xero", "/dev/outbox"]) {
    await bh.goto(path);
    await expect(bh, path).toHaveURL(/\/portal$/);
  }
  for (const path of [`/api/invoices/${run.portalId1}/file`, `/api/invoices/${run.hiddenId}/file`, `/api/portal/${run.hiddenRequestId}/document`, `/api/portal/${run.hiddenId}/document`, "/api/portal/not-an-id/document"]) {
    expect((await bh.request.get(path)).status(), path).toBe(404);
  }
  for (const path of ["/api/xero/sync", "/api/invoices/upload/start"]) {
    const res = await bh.request.post(path, { headers: { origin: BASE_URL, "content-type": "application/json" }, data: {}, maxRedirects: 0 });
    expect([303, 307, 308], path).toContain(res.status());
    expect(res.headers()["location"], path).toMatch(/\/portal$/);
  }
  for (const id of [run.hiddenRequestId, run.hiddenId, crypto.randomUUID(), "not-an-id"]) {
    await bh.goto(`/portal/${id}`);
    await expect(bh.getByRole("heading", { name: "This request is not available" }), id).toBeVisible();
    await expect(bh.locator("body")).not.toContainText(run.hiddenNumber);
    await expect(bh.locator("body")).not.toContainText("Hidden Supplier");
  }

  // ------------------------------------------------------------------ deciding
  await bh.goto(`/portal/${req1}`);
  const decision = bh.getByRole("form", { name: "Your decision" });
  await decision.getByRole("button", { name: "Reject" }).click();
  await expect(bh.getByRole("alert").filter({ hasText: "Add a comment saying why you are rejecting this invoice." })).toBeVisible();
  await decision.getByLabel("Comment (optional to approve, required to reject)").fill("Within the Q4 events budget");
  await decision.getByRole("button", { name: "Approve" }).click();
  // The page refreshes into its decided state at once (the form is replaced), and stays so on reload.
  await expect(bh.getByText(/^You approved this on /)).toBeVisible();
  await bh.reload();
  await expect(bh.getByText(/^You approved this on /)).toBeVisible();
  await expect(bh.getByText("Your comment: Within the Q4 events budget")).toBeVisible();
  await expect(bh.getByRole("button", { name: "Approve" })).toHaveCount(0);

  // A cancelled request says so, with the reason, and cannot be decided.
  const cancel = await ap.rpc("cancel_department_request", { p_request: req2, p_comment: "Paid from the head office budget instead" });
  expect(cancel.error, cancel.error?.message).toBeNull();
  await runQueuedJobs();
  await expect
    .poll(async () => (await service.from("email_outbox").select("id").eq("request_id", req2).eq("template", "approval_cancelled")).data?.length ?? 0, { timeout: 60_000 })
    .toBe(1);
  await bh.goto(`/portal/${req2}`);
  await expect(bh.getByText(/^This request was cancelled on .*, so there is nothing for you to do\.$/)).toBeVisible();
  await expect(bh.getByText("Reason: Paid from the head office budget instead")).toBeVisible();
  await expect(bh.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await noSideScroll(bh);
  await bh.goto("/portal");
  await expect(bh.getByRole("region", { name: "Earlier requests" })).toContainText("Cancelled");
  await expect(bh.getByRole("region", { name: "Earlier requests" })).toContainText("You approved it");

  // ------------------------------------------------------------------ the requester is told; AP approves as normal
  await expect
    .poll(async () => (await service.from("email_outbox").select("id").eq("request_id", req1).eq("template", "approval_decided")).data?.length ?? 0, { timeout: 60_000 })
    .toBe(1);
  const decided = await outboxBody(page, `Invoice ${run.portalNumber1} from Larkfield Test Services Ltd was approved`, E2E_ADMIN);
  expect(decided).toContain(`${BASE_URL}/review-queue/${run.portalId1}`);
  expect(decided).not.toContain("Within the Q4 events budget");
  const { data: blocker } = await ap.rpc("why_cannot_approve", { p_invoice: run.portalId1 });
  expect(blocker).toBeNull(); // the department approved; AP's own approval is still needed, and allowed

  await phone.close();
});
