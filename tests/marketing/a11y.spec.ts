import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// axe (WCAG 2.2 A and AA rules): no serious or critical violations on the marketing pages, at three widths, and in the
// form's error and Other states. Anything minor or moderate is listed in the failure message too.

async function scan(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const summary = r.violations.map((v) => `${v.impact}: ${v.id} (${v.nodes.length}) ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(bad, `${label}\n${summary.join("\n")}`).toEqual([]);
  return summary;
}

for (const width of [390, 768, 1024, 1440]) {
  test(`axe: the landing page and the privacy policy at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await scan(page, `landing ${width}`);
    await page.goto("/privacy");
    await scan(page, `privacy ${width}`);
  });
}

test("axe: the form showing its errors, and with Other chosen", async ({ page }) => {
  await page.goto("/");
  const form = page.locator("#walkthrough");
  await form.getByRole("button", { name: "Book my 20-minute walkthrough" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await scan(page, "form errors");
  await page.getByLabel("Accounting system").selectOption("Other");
  await scan(page, "form other");
});
