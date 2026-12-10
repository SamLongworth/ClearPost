import { expect, test } from "@playwright/test";

// The privacy policy (draft): reachable from the footer and the form, says what the form collects and why, and is
// not indexed while it is a draft. No staging notice outside staging.

test("the privacy policy: linked from the footer and the form, and what it covers", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("note", { name: "Staging" })).toHaveCount(0);
  await expect(page.locator("footer").getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
  await expect(page.locator("#walkthrough").getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", "/privacy");
  await page.goto("/privacy");
  const policy = page.locator(".mk-legal");
  await expect(policy.getByRole("heading", { level: 2 })).toHaveText([
    "Who we are",
    "What the walkthrough form collects",
    "Why we use it, and our lawful basis",
    "How long we keep it",
    "Who sees it",
    "Cookies and analytics",
    "The companies we use",
    "Your rights",
    "Changes",
  ]);
  await expect(policy).toContainText("legitimate interests");
  await expect(policy).toContainText("24 months");
  await expect(policy).toContainText("sets no cookies");
  for (const name of ["Supabase", "Vercel", "Sentry", "Anthropic", "Postmark", "Cloudflare"]) await expect(policy).toContainText(name);
  await expect(policy.getByRole("note")).toContainText("Draft");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  expect(await page.context().cookies()).toEqual([]);
});

test("robots.txt and sitemap.xml: the landing page only, the app never", async ({ request }) => {
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Allow: /$");
  expect(robots).toContain("Disallow: /");
  expect(robots).toContain("Sitemap:");
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("<loc>");
  expect(sitemap).not.toContain("/privacy"); // still a draft
  expect(sitemap).not.toContain("review-queue");
});
