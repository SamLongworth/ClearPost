import { expect, test, type Page, type Route } from "@playwright/test";

const BASE = "http://localhost:3103";
const form = (page: Page) => page.locator("form.mk-form");

/** Stand-in for the endpoint: the browser tests have no database. The real endpoint is tested in unit tests. */
async function fakeEndpoint(page: Page, respond: (route: Route) => Promise<void> | void) {
  await page.route("**/api/marketing/lead", respond);
}
const ok = (route: Route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });

test("the form has the agreed fields and limits", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Work email")).toHaveAttribute("required", "");
  const select = page.getByLabel("Accounting system");
  await expect(select).toHaveAttribute("required", "");
  expect(await select.locator("option").allTextContents()).toEqual(["Choose one", "Xero", "Sage", "QuickBooks", "NetSuite", "Microsoft Dynamics 365", "Other"]);
  await expect(page.getByLabel(/Anything else we should know/)).toHaveAttribute("maxlength", "500");
  await expect(page.getByLabel("Which system?")).toHaveCount(0);
  await expect(form(page).getByRole("button", { name: "Book my 20-minute walkthrough" })).toBeVisible();
  await expect(form(page).getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", "/privacy");
  // The hidden field is not seen, not reached by keyboard, and hidden from assistive technology.
  const hp = page.locator(".mk-hp");
  expect(await hp.getAttribute("aria-hidden")).toBe("true");
  expect(await page.locator("#lead-website").getAttribute("tabindex")).toBe("-1");
  expect((await hp.boundingBox())!.x).toBeLessThan(0);
});

test("Which system? appears and is required only for Other", async ({ page }) => {
  await page.goto("/");
  const select = page.getByLabel("Accounting system");
  await select.selectOption("Other");
  const other = page.getByLabel("Which system?");
  await expect(other).toBeVisible();
  await expect(other).toHaveAttribute("required", "");
  await expect(other).toHaveAttribute("maxlength", "100");
  await select.selectOption("Sage");
  await expect(page.getByLabel("Which system?")).toHaveCount(0);
});

test("validation: inline on blur, and a summary on submit", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Work email").fill("nope");
  await page.getByLabel("Work email").blur();
  await expect(page.locator("#lead-email-error")).toHaveText(/valid email/);
  await form(page).getByRole("button", { name: "Book my 20-minute walkthrough" }).click();
  const summary = page.getByRole("alert").filter({ hasText: "Check these before you send" });
  await expect(summary).toBeVisible();
  await expect(summary.locator("li")).toHaveCount(2); // email and accounting system
  await page.getByLabel("Accounting system").selectOption("Other");
  await form(page).getByRole("button", { name: "Book my 20-minute walkthrough" }).click();
  await expect(summary.locator("li")).toHaveCount(2); // the accounting system is fixed, Which system? is now missing
  await expect(page.locator("#lead-erpOther-error")).toHaveText("Tell us which system.");
});

test("submitting sends the right fields, shows a plain confirmation and does not leave the page", async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  await fakeEndpoint(page, (route) => {
    sent = route.request().postDataJSON();
    return ok(route);
  });
  await page.goto("/");
  const url = page.url();
  await page.getByLabel("Work email").fill("sam@example.co.uk");
  await page.getByLabel("Accounting system").selectOption("Other");
  await page.getByLabel("Which system?").fill("Pastel");
  await page.locator(".mk-more summary").click(); // "Add a phone number or note"
  await page.getByLabel(/Phone number/).fill("07700 900123");
  await page.getByLabel(/Anything else/).fill("Mostly PDFs.");
  await page.waitForTimeout(3100); // the form refuses to be filled in faster than this
  await form(page).getByRole("button", { name: "Book my 20-minute walkthrough" }).click();
  const heading = page.getByRole("heading", { name: "Thanks, we have your request." });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.getByText("We'll reply to sam@example.co.uk within 24 hours.")).toBeVisible();
  expect(page.url()).toBe(url);
  expect(sent).toMatchObject({ email: "sam@example.co.uk", erp: "Other", erpOther: "Pastel", phone: "07700 900123", comment: "Mostly PDFs.", website: "" });
  expect((sent as unknown as { token: string }).token).toMatch(/^\d{10,16}\.[\w-]+$/);
  await expect(form(page)).toHaveCount(0);
});

test("a failed send keeps what was typed and says so", async ({ page }) => {
  await fakeEndpoint(page, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: "Something went wrong and your request was not sent." }) }));
  await page.goto("/");
  await page.getByLabel("Work email").fill("sam@example.co.uk");
  await page.getByLabel("Accounting system").selectOption("Xero");
  await form(page).getByRole("button", { name: "Book my 20-minute walkthrough" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "was not sent" })).toBeVisible();
  await expect(page.getByLabel("Work email")).toHaveValue("sam@example.co.uk");
  await expect(form(page).getByRole("button", { name: "Book my 20-minute walkthrough" })).toBeEnabled();
});

test("the real endpoint: a honeypot is answered like a success, bad input and a quick form are refused", async ({ request }) => {
  const post = (data: Record<string, unknown>) => request.post(`${BASE}/api/marketing/lead`, { data, headers: { "x-forwarded-for": "203.0.113.50" } });
  const honeypot = await post({ email: "bot@example.com", erp: "Xero", website: "http://spam.example", token: "x" });
  expect(honeypot.status()).toBe(200);
  expect(await honeypot.json()).toEqual({ ok: true });
  const invalid = await post({ email: "nope", erp: "", token: "x" });
  expect(invalid.status()).toBe(400);
  expect((await invalid.json()).errors).toMatchObject({ email: expect.any(String), erp: expect.any(String) });
  const forged = await post({ email: "a@example.com", erp: "Xero", token: "1800000000000.forged-forged-forged-forged" });
  expect(forged.status()).toBe(400);
});

test("no cookies are set by the page or by sending the form", async ({ page, context }) => {
  await fakeEndpoint(page, ok);
  await page.goto("/");
  await page.getByLabel("Work email").fill("sam@example.co.uk");
  await page.getByLabel("Accounting system").selectOption("Xero");
  await page.waitForTimeout(3100);
  await form(page).getByRole("button", { name: "Book my 20-minute walkthrough" }).click();
  await expect(page.getByRole("heading", { name: "Thanks, we have your request." })).toBeVisible();
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test("no JavaScript: a plain form posts to the endpoint, with the system name field shown", async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  let body = "";
  let method = "";
  await page.route("**/api/marketing/lead", (route) => {
    method = route.request().method();
    body = route.request().postData() ?? "";
    return route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Thanks, we have your request.</h1>" });
  });
  await page.goto(`${BASE}/`);
  await expect(page.locator("form.mk-form")).toHaveAttribute("action", "/api/marketing/lead");
  await expect(page.locator("form.mk-form")).toHaveAttribute("method", "post");
  await page.locator("#lead-email").fill("sam@example.co.uk");
  await page.locator("#lead-erp").selectOption("Other");
  await expect(page.locator("#lead-erpOther-plain")).toBeVisible();
  await page.locator("#lead-erpOther-plain").fill("Pastel");
  await page.getByRole("button", { name: "Book my 20-minute walkthrough" }).last().click();
  await expect(page.getByRole("heading", { name: "Thanks, we have your request." })).toBeVisible();
  expect(method).toBe("POST");
  const params = new URLSearchParams(body);
  expect(Object.fromEntries(params)).toMatchObject({ email: "sam@example.co.uk", erp: "Other", erpOther: "Pastel", website: "" });
  expect(params.get("token")).toMatch(/^\d{10,16}\.[\w-]+$/);
  await ctx.close();
});

test("phone: the form fits and stacks under the sub-headline", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const sub = (await page.locator(".mk-signup-sub").boundingBox())!;
  const email = (await page.locator("#lead-email").boundingBox())!;
  expect(email.y).toBeGreaterThan(sub.y + sub.height);
  expect(email.width).toBeGreaterThan(300);
});

test("the reply promise sits directly under the button, and the form is the page's only button", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const button = (await form(page).getByRole("button", { name: "Book my 20-minute walkthrough" }).boundingBox())!;
  const reply = page.locator(".mk-reply");
  await expect(reply).toHaveText("We'll reply within 24 hours.");
  const r = (await reply.boundingBox())!;
  expect(r.y - (button.y + button.height)).toBeLessThan(24);
  expect(r.y).toBeGreaterThan(button.y);
  await expect(page.getByRole("button")).toHaveCount(1);
});
