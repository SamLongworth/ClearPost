import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { aal2Client, nextCode, signIn } from "./support/auth";
import { OUT, localSupabase, runQueuedJobs } from "./support/env";
import { E2E_ADMIN } from "./support/globalSetup";
import { inviteAndOnboard } from "./support/portal";

// Department approval, stage 4: AP sends from the invoice screen (choosing from a list, with a note shown in
// the portal but never in the email); labels on the queue and invoice screen, filterable; a department
// renamed without changing who sees what; a budget holder who uploaded the invoice cannot be chosen; and a
// removed budget holder loses access at once, with their pending invoice back with AP. Synthetic data only.

type Run = { deptIds: string[]; deptNumbers: string[] };

async function queueRow(page: Page, number: string) {
  await page.goto("/review-queue");
  return page.getByRole("row").filter({ hasText: number });
}

test("send for approval, labels and filter, departments as labels, segregation, removal", async ({ page, browser }) => {
  test.setTimeout(420_000);
  const run = JSON.parse(readFileSync(join(OUT, "run.json"), "utf8")) as Run;
  const [d1, d2, d3] = run.deptIds;
  const [n1, n2, n3] = run.deptNumbers;
  const suffix = String(Date.now()).slice(-6);
  const dept = `Events ${suffix}`;
  const renamed = `Brand events ${suffix}`;
  const holder = { name: `Robin Ash${suffix}`, email: `e2e-dept-holder-${suffix}@example.test`, department: dept, password: "dept-e2e-password-1" };
  const short = `R. Ash${suffix}`; // how the screens show the name
  const service = createClient(localSupabase().url, localSupabase().serviceKey, { auth: { persistSession: false } });
  page.on("dialog", (d) => d.accept()); // confirm "Remove"

  await signIn(page, E2E_ADMIN);
  const { page: bh, context } = await inviteAndOnboard(page, browser, holder);
  const { data: users } = await service.auth.admin.listUsers({ perPage: 1000 });
  const holderId = users.users.find((u) => u.email === holder.email)!.id;

  // ------------------------------------------------------------------ AP sends from the invoice screen
  await page.goto(`/review-queue/${d1}`);
  const section = page.getByRole("region", { name: "Department approval" });
  const send = section.getByRole("form", { name: "Send for approval" });
  await send.getByRole("combobox", { name: "Budget holder" }).selectOption({ label: `${short} (${dept})` });
  await send.getByLabel("Note for the budget holder (optional; shown in the portal, never in the email)").fill("Check against the Q1 events plan");
  await send.getByRole("button", { name: "Send for approval" }).click();
  // The screen refreshes into the "awaiting" state (the send form is replaced), and stays so on reload.
  await expect(page.getByRole("navigation", { name: "Invoice" }).getByText(`Awaiting ${dept}`)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Invoice" }).getByText(`Awaiting ${dept}`)).toBeVisible();
  await expect(page.getByRole("region", { name: "Department approval" })).toContainText(`Sent to ${short} (${dept})`);
  await expect(page.getByRole("region", { name: "Department approval" })).toContainText("Note for the budget holder: Check against the Q1 events plan");
  await expect(page.getByRole("button", { name: "Approve and post draft bill to Xero" })).toBeDisabled();
  await expect(page.getByText(`Waiting for approval from ${dept}.`)).toBeVisible();

  // The note is in the portal, never in the email.
  await runQueuedJobs();
  await expect.poll(async () => (await service.from("email_outbox").select("body_text").eq("to_address", holder.email).eq("template", "approval_requested")).data?.length ?? 0, { timeout: 60_000 }).toBe(1);
  const { data: emails } = await service.from("email_outbox").select("body_text, subject").eq("to_address", holder.email).eq("template", "approval_requested");
  expect(`${emails![0].subject}\n${emails![0].body_text}`).not.toContain("Q1 events plan");
  await bh.goto("/portal");
  await bh.getByRole("link").filter({ hasText: n1 }).click();
  await expect(bh.getByRole("region", { name: "Note from the accounts team" })).toContainText("Check against the Q1 events plan");

  // ------------------------------------------------------------------ labels on the queue, filterable
  let row = await queueRow(page, n1);
  await expect(row).toContainText(`Awaiting ${dept}`);
  const filter = page.getByLabel("Department approval");
  await filter.selectOption("awaiting");
  await expect(page.getByRole("row").filter({ hasText: n1 })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: n2 })).toHaveCount(0);
  await filter.selectOption("approved");
  await expect(page.getByRole("row").filter({ hasText: n1 })).toHaveCount(0);

  // ------------------------------------------------------------------ a department is a label: renaming changes nothing else
  await page.goto("/settings/budget-holders");
  const deptRow = page.getByRole("form", { name: `Rename ${dept}` });
  await deptRow.getByLabel("Name").fill(renamed);
  await deptRow.getByRole("button", { name: "Rename" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Department renamed." })).toBeVisible();
  row = await queueRow(page, n1);
  await expect(row).toContainText(`Awaiting ${renamed}`);
  await bh.goto("/portal");
  await expect(bh.getByRole("region", { name: "Waiting for you" })).toContainText(n1); // still theirs, nothing more
  await expect(bh.getByRole("region", { name: "Waiting for you" })).toContainText(renamed);

  // The budget holder approves: "Approved by", on the queue and the invoice screen, and in the filter.
  await bh.getByRole("link").filter({ hasText: n1 }).click();
  await bh.getByRole("form", { name: "Your decision" }).getByRole("button", { name: "Approve" }).click();
  await expect(bh.getByText(/^You approved this on /)).toBeVisible();
  row = await queueRow(page, n1);
  await expect(row).toContainText(`Approved by ${renamed}`);
  await page.getByLabel("Department approval").selectOption("approved");
  await expect(page.getByRole("row").filter({ hasText: n1 })).toBeVisible();
  await page.goto(`/review-queue/${d1}`);
  await expect(page.getByRole("navigation", { name: "Invoice" }).getByText(`Approved by ${renamed}`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve and post draft bill to Xero" })).toBeEnabled(); // AP still approves, as normal

  // ------------------------------------------------------------------ never someone who uploaded, coded or verified the invoice
  await service.from("invoices").update({ uploaded_by: holderId }).eq("id", d2); // recorded as its uploader
  await page.goto(`/review-queue/${d2}`);
  const option = page.getByRole("region", { name: "Department approval" }).getByRole("option", { name: `${short} (${renamed}) (uploaded this invoice)` });
  await expect(option).toBeDisabled();
  const ap = await aal2Client(E2E_ADMIN);
  const { data: deptRec } = await service.from("departments").select("id").eq("name", renamed).single();
  const forced = await ap.rpc("request_department_approval", { p_invoice: d2, p_assignee: holderId, p_department: deptRec!.id, p_note: null });
  expect(forced.error?.message).toBe("That person uploaded, coded or verified this invoice, so they cannot approve it.");

  // ------------------------------------------------------------------ removing a budget holder
  await page.goto(`/review-queue/${d3}`);
  const send3 = page.getByRole("region", { name: "Department approval" }).getByRole("form", { name: "Send for approval" });
  await send3.getByRole("combobox", { name: "Budget holder" }).selectOption({ label: `${short} (${renamed})` });
  await send3.getByRole("button", { name: "Send for approval" }).click();
  await expect(page.getByRole("region", { name: "Department approval" })).toContainText(`Sent to ${short} (${renamed})`);
  const holderDb = await aal2Client(holder.email, holder.password); // a session from before the removal
  await bh.goto("/portal");
  await expect(bh.getByRole("region", { name: "Waiting for you" })).toContainText(n3);
  const { data: req3 } = await service.from("approval_requests").select("id").eq("invoice_id", d3).single();

  await page.goto("/settings/budget-holders");
  await page.getByRole("form", { name: `Remove ${short}` }).getByRole("button", { name: "Remove" }).click();
  // They leave the list at once (the page refreshes; the row and its message go with them).
  await expect(page.getByRole("form", { name: `Remove ${short}` })).toHaveCount(0);

  // The invoice is back with AP as needs review, with the reason; the request is cancelled; the email queued.
  await page.goto(`/review-queue/${d3}`);
  await expect(page.getByRole("navigation", { name: "Invoice" })).toContainText("Needs review");
  await expect(page.getByText(`Approval request cancelled: ${holder.name} was removed as a budget holder. Send it to someone else or approve it.`)).toBeVisible();
  await expect(page.getByRole("region", { name: "Department approval" })).toContainText("Cancelled");
  await runQueuedJobs();
  await expect.poll(async () => (await service.from("email_outbox").select("id").eq("request_id", req3!.id).eq("template", "approval_cancelled")).data?.length ?? 0, { timeout: 60_000 }).toBe(1);

  // Access is gone at once: the open session reads nothing, pages and the document refuse, and sign-in fails.
  expect((await holderDb.rpc("portal_requests")).data).toEqual([]);
  expect((await holderDb.rpc("portal_invoice", { p_request: req3!.id })).error?.message).toBe("Request not found.");
  expect((await holderDb.from("invoices").select("id")).data ?? []).toEqual([]);
  await bh.goto("/portal");
  await expect(bh).toHaveURL(/\/(no-access|login)$/);
  // The document: refused (404), or the session itself is refused and the request sent to sign in.
  const docRes = await bh.request.get(`/api/portal/${req3!.id}/document`, { maxRedirects: 0 });
  expect([302, 303, 307, 404]).toContain(docRes.status());
  expect(docRes.headers()["content-type"] ?? "").not.toContain("pdf");
  if (docRes.status() !== 404) expect(docRes.headers()["location"]).toMatch(/\/login$/);
  const fresh = await browser.newContext();
  const login = await fresh.newPage();
  await login.goto("/login");
  await login.getByLabel("Email address").fill(holder.email);
  await login.getByLabel("Password").fill(holder.password);
  await login.getByRole("button", { name: "Sign in" }).click();
  await expect(login.getByRole("alert").filter({ hasText: "The email address or password is incorrect." })).toBeVisible();
  await expect(login).toHaveURL(/\/login$/);
  await fresh.close();
  await context.close();

  // ------------------------------------------------------------------ re-adding the removed budget holder
  await page.goto("/settings/budget-holders");
  const reinvite = page.getByRole("form", { name: "Invite a budget holder" });
  await reinvite.getByLabel("Name").fill(holder.name);
  await reinvite.getByLabel("Email address").fill(holder.email);
  await reinvite.getByLabel("Department").fill(renamed);
  await reinvite.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("status").filter({ hasText: `Invitation sent to ${holder.email}.` })).toBeVisible();
  await expect(page.getByRole("form", { name: `Remove ${short}` })).toHaveCount(1);
  const { data: readded } = await service.from("invoice_events").select("detail").eq("event_type", "tenant.budget_holder_readded").order("id", { ascending: false }).limit(1).single();
  expect(readded!.detail).toMatchObject({ user_id: holderId, unblocked: true });

  // Their invitation is a one-time sign-in link: they keep their password and authenticator.
  await page.goto("/dev/outbox");
  const again = await page.getByRole("listitem").filter({ hasText: `To ${holder.email}` }).filter({ hasText: "has invited you to approve invoices" }).first().locator("pre").innerText();
  const signInPath = again.match(/\/auth\/accept\?token_hash=[0-9a-f]+&type=magiclink/)?.[0];
  expect(signInPath, "re-add link").toBeTruthy();
  const back = await browser.newContext();
  const returning = await back.newPage();
  await returning.goto(signInPath!);
  await returning.getByRole("button", { name: "Accept invitation" }).click();
  await returning.waitForURL(/\/mfa$/); // no new password: straight to their existing two-step code
  await returning.getByLabel("Verification code").fill(await nextCode(holder.email));
  await returning.getByRole("button", { name: "Verify" }).click();
  await returning.waitForURL(/\/portal$/);
  await expect(returning.getByRole("region", { name: "Waiting for you" })).toContainText("Nothing is waiting for you.");

  // And they can sign in normally again.
  const later = await browser.newContext();
  const signin = await later.newPage();
  await signin.goto("/login");
  await signin.getByLabel("Email address").fill(holder.email);
  await signin.getByLabel("Password").fill(holder.password);
  await signin.getByRole("button", { name: "Sign in" }).click();
  await signin.waitForURL(/\/mfa$/);
  await signin.getByLabel("Verification code").fill(await nextCode(holder.email));
  await signin.getByRole("button", { name: "Verify" }).click();
  await signin.waitForURL(/\/portal$/);
  await later.close();
  await back.close();

  // Someone who belongs to another organisation cannot be added this way.
  await page.goto("/settings/budget-holders");
  const other = page.getByRole("form", { name: "Invite a budget holder" });
  await other.getByLabel("Name").fill("Priya Nair");
  await other.getByLabel("Email address").fill("viewer@hartley-webb.example.test");
  await other.getByLabel("Department").fill(renamed);
  await other.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("status").filter({ hasText: "That email address belongs to someone in another organisation on Clearpost. Contact Clearpost support." })).toBeVisible();
});
