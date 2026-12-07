import { expect, test } from "@playwright/test";

// The page as a whole after the redesign (docs/LANDING_REDESIGN.md section 2): its order, the sections that were
// removed, and the facts in How it works and Security with the flags off.

test("order: hero, benefit tiles, ticker, features, how it works, security, the form", async ({ page }) => {
  await page.goto("/");
  const sections = await page.locator("main > section").evaluateAll((els) => els.map((e) => e.id || e.className.split(" ")[0]));
  expect(sections).toEqual(["mk-hero", "mk-ticker", "features", "how-it-works", "security", "walkthrough"]);
  // The old sections and their assets are gone.
  for (const id of ["see-it", "checks", "feature-cards"]) await expect(page.locator(`#${id}`)).toHaveCount(0);
  await expect(page.locator(".mk-benefit, .mk-bento-tile")).toHaveCount(0);
  expect((await page.request.get("/marketing/product/invoice-detail.png")).status()).toBe(404);
  // Every "Request a walkthrough" goes to the form.
  const hrefs = await page.getByRole("link", { name: "Request a walkthrough" }).evaluateAll((els) => els.map((e) => e.getAttribute("href")));
  expect(hrefs.length).toBeGreaterThanOrEqual(2);
  expect(new Set(hrefs)).toEqual(new Set(["#walkthrough"]));
});

test("how it works: step 1 says upload while live intake is off", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".mk-step").first()).toContainText("Upload supplier invoices as PDFs or photos");
  await expect(page.locator("#how-it-works")).not.toContainText("Forward supplier emails");
});

test("security: the backed facts, nothing about where data is stored, no flagged company facts", async ({ page }) => {
  await page.goto("/");
  const s = page.locator("#security");
  await expect(s.locator("h2")).toHaveText("Built to be audited.");
  await expect(s.locator("li h3")).toHaveText([
    "Two-step verification for every user.",
    "Nothing posts without a named approver.",
    "Separation of duties.",
    "Changed bank details are held.",
    "Every action logged.",
    "Each client's data kept separate.",
    "Bank details encrypted.",
  ]);
  await expect(s).not.toContainText("UK");
  await expect(s).not.toContainText("ICO");
  await expect(s).not.toContainText("indemnity");
});
