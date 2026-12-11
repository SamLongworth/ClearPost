import { mkdirSync } from "node:fs";
import { test } from "@playwright/test";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { SHOTS, SHOT_SIZES } from "@/components/marketing/features/shots";

// npm run capture:marketing: draws each feature image with the app's own components and styles (the landing page's
// stylesheet and fonts, on a production build), at a fixed box per size, and writes it as WebP. No scaling after
// capture: the image is taken at the device pixel ratio it is served for, so nothing is blurred or stretched.
const OUT = "public/marketing/features";

for (const [size, s] of Object.entries(SHOT_SIZES)) {
  test(`capture the feature images: ${size}`, async ({ browser }) => {
    mkdirSync(OUT, { recursive: true });
    const context = await browser.newContext({ viewport: { width: s.viewport, height: 1000 }, deviceScaleFactor: s.dpr, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    for (const shot of SHOTS) {
      const html = renderToStaticMarkup(shot.content);
      await page.evaluate(
        ({ html, w, h, scale }) => {
          document.body.innerHTML = `<div id="shot" style="width:${w}px;height:${h}px;overflow:hidden;background:var(--color-page)"><div class="mk-frag" style="zoom:${scale};width:${w / scale}px;min-height:${h / scale}px">${html}</div></div>`;
          document.body.style.margin = "0";
        },
        { html, w: s.width, h: s.height, scale: s.scale },
      );
      await page.evaluate(() => document.fonts.ready);
      const png = await page.locator("#shot").screenshot({ animations: "disabled" });
      await sharp(png).webp({ quality: 86, effort: 6 }).toFile(`${OUT}/${shot.name}-${size}.webp`);
    }
    await context.close();
  });
}
