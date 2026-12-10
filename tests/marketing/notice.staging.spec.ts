import { expect, test } from "@playwright/test";

// On staging the marketing pages build and say plainly that they are draft content (lib/marketing/publish.ts), and
// search engines are told not to index them.

for (const path of ["/", "/privacy"]) {
  test(`staging, draft content: the notice on ${path}, and noindex`, async ({ page }) => {
    await page.goto(path);
    const notice = page.getByRole("note", { name: "Staging" });
    await expect(notice).toContainText("Staging, draft content, unreleased claims.");
    await expect(notice).toContainText("company details are placeholders");
    await expect(notice).toContainText("the privacy policy is a draft");
    await expect(notice).toContainText("MARKETING_LEAD_SECRET");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    // At the very top, 14 px or more.
    expect(await notice.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
  });
}

test("staging: the privacy policy says it is a draft", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy policy");
  await expect(page.getByRole("note").filter({ hasText: "Draft: this policy has not yet been approved" })).toBeVisible();
});

test("staging: robots.txt disallows everything and the sitemap is empty", async ({ request }) => {
  expect(await (await request.get("/robots.txt")).text()).toMatch(/Disallow: \/\s*$/m);
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("<loc>");
});
