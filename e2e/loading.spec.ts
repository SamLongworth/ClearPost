import { expect, test } from "@playwright/test";
import { signIn } from "./support/auth";
import { E2E_ADMIN } from "./support/globalSetup";

// Every signed-in page has a loading frame (its loading.tsx), sent ahead of the page's data. In production
// Next.js prefetches that frame when a link is hovered, so a click shows it at once; the dev server used by
// these tests does not prefetch, so this checks the frame is part of each page's response, with the right
// shape, and that it is replaced by the page.
test("each signed-in page streams a loading placeholder in its own shape, then the page", async ({ page }) => {
  await signIn(page, E2E_ADMIN);
  await page.goto("/review-queue");
  await expect(page.getByRole("heading", { name: "Review queue" })).toBeVisible();
  const invoiceHref = await page.locator('a[href^="/review-queue/"]').first().getAttribute("href");

  const cases: [string, string][] = [
    ["/suppliers", "Loading the page"],
    ["/settings", "Loading the page"],
    ["/review-queue", "Loading the review queue"],
    [invoiceHref!, "Loading the invoice"],
  ];
  for (const [path, label] of cases) {
    // The navigation payload, as the browser's router asks for it.
    const payload = await page.evaluate(async (p) => (await fetch(p, { headers: { RSC: "1" } })).text(), path);
    expect(payload, path).toContain("page-loading");
    expect(payload, path).toContain(label);
  }

  // A real click: the page arrives, and no placeholder is left behind.
  await page.getByRole("navigation").getByRole("link", { name: "Suppliers" }).click();
  await expect(page.getByRole("heading", { name: "Suppliers" })).toBeVisible();
  await expect(page.getByTestId("page-loading")).toHaveCount(0);
});
