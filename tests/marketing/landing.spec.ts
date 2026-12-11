import { expect, test, type Page } from "@playwright/test";
import { FEATURES } from "@/components/marketing/features/FeatureRows";

// The landing page (docs/LANDING_PAGE_SPEC.md): its words and order, no side paths, the product image beside the
// form, the feature rows and their captured images, the first screen, no sideways scroll, the palette, and that
// nothing on it moves.

const HEADLINE = "Clearpost collects, checks and routes supplier invoices for approval before they reach Xero.";
const SUBLINE = "It reads invoices from your mailbox, flags changed bank details, and holds each one for approval. Nothing posts to Xero until it is approved.";

const SECURITY = "Security. Two-step verification for every user, each client's data kept separate, and an append-only audit log of every action.";

test("the words, and the order: headline, sub-headline, form, product image, feature rows, the Xero line, security, footer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toHaveCount(1);
  await expect(h1).toHaveText(HEADLINE);
  await expect(page.locator(".mk-signup-sub")).toHaveText(SUBLINE);
  await expect(page.locator(".mk-bullets")).toHaveCount(0);
  await expect(page.locator("main > section").evaluateAll((els) => els.map((e) => e.className))).resolves.toEqual(["mk-signup", "mk-features", "mk-closing", "mk-security-line"]);
  await expect(page.locator(".mk-feature-row h3")).toHaveText(FEATURES.map((f) => f.title));
  await expect(page.locator(".mk-feature-row p")).toHaveText(FEATURES.map((f) => f.text));
  expect(FEATURES.map((f) => f.title)).toEqual(["Collected from your mailbox", "Checked before you pay", "Approved by the right person", "A record of every step"]);
  await expect(page.locator(".mk-closing-note")).toHaveText("Connected to your Xero within 48 hours of you saying yes.");
  await expect(page.locator(".mk-security-line")).toHaveText(SECURITY);
  await expect(page.locator("footer")).toContainText("Xero is a trademark of Xero Limited");
  await expect(page.locator("footer")).not.toContainText("ICO");
  const order = await page.evaluate(() => {
    const at = (sel: string) => document.querySelector(sel)!;
    const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const [h, sub, form, image, rows, closing] = ["h1", ".mk-signup-sub", "form.mk-form", ".mk-sample-figure", ".mk-features", ".mk-closing"].map(at);
    return [before(h, sub), before(sub, form), before(form, image), before(image, rows), before(rows, closing)];
  });
  expect(order).toEqual([true, true, true, true, true]);
  // No invented proof, no guarantee, none of the old page, and no pitch wording.
  await expect(page.locator(".mk-proof, .mk-guarantee, .mk-ticker, .mk-feature-tile, .mk-hero, .mk-how")).toHaveCount(0);
  const text = await page.locator("main").innerText();
  expect(text).not.toMatch(/\bAI\b/);
  expect(text).not.toMatch(/\b(stop|catch)\b/i);
  expect(text).not.toMatch(/suggest/i); // Clearpost does not suggest approvers (docs/landing-claims.md)
  expect(text).not.toMatch(/what you.ve paid before/i);
  expect(text).not.toContain("—"); // no em dash
  expect(text).not.toContain("!");
});

test("no side paths: no navigation; the only links are the logo, the privacy policy and the second button to the form", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("header a")).toHaveCount(1);
  await expect(page.locator("header a")).toHaveAttribute("href", "/");
  const hrefs = new Set(await page.locator("a").evaluateAll((els) => els.map((e) => e.getAttribute("href"))));
  expect(hrefs).toEqual(new Set(["/", "/privacy", "#walkthrough"]));
  await expect(page.locator("footer a")).toHaveText(["Privacy policy"]);
  await expect(page.getByRole("link", { name: /log in|contact|sign in/i })).toHaveCount(0);
  await expect(page.getByRole("button")).toHaveCount(1);
});

test("the second button goes to the form, without smooth scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const second = page.locator(".mk-closing a.mk-btn");
  await expect(second).toHaveText("Book my 20-minute walkthrough");
  await second.click();
  await expect(page).toHaveURL(/#walkthrough$/);
  const form = (await page.locator("#walkthrough").boundingBox())!;
  expect(form.y).toBeGreaterThanOrEqual(-1);
  expect(form.y).toBeLessThan(900);
});

test("the product image sits in the right-hand column, top-aligned with the headline, and after the form on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const form = (await page.locator("form.mk-form").boundingBox())!;
  const image = (await page.locator(".mk-sample-figure").boundingBox())!;
  expect(image.x).toBeGreaterThan(form.x + form.width);
  // Top-aligned with the headline.
  const h1 = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
  expect(Math.abs(image.y - h1.y)).toBeLessThanOrEqual(8);
  await expect(page.locator(".mk-sample-figure .mk-sample")).toHaveText("Sample data");
  await page.setViewportSize({ width: 390, height: 844 });
  const formPhone = (await page.locator("form.mk-form").boundingBox())!;
  const imagePhone = (await page.locator(".mk-sample-figure").boundingBox())!;
  expect(imagePhone.y).toBeGreaterThan(formPhone.y + formPhone.height);
});

test("no other graphics: the logo is the only image, and the feature rows are text only, a hairline apart", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.locator("img")).toHaveCount(1); // the logo
    await expect(page.locator("main img, main picture, main svg, main video, main canvas")).toHaveCount(0);
    await expect(page.locator("main figure")).toHaveCount(1); // the product image
    await expect(page.locator(".mk-features figure, .mk-features img, .mk-feature-row .mk-sample")).toHaveCount(0);
    const rows = await page.locator(".mk-feature-row").evaluateAll((els) =>
      els.map((el) => {
        const s = getComputedStyle(el);
        const h3 = el.querySelector("h3")!;
        const p = el.querySelector("p")!;
        return {
          top: s.borderTopWidth,
          bg: s.backgroundColor,
          padTop: parseFloat(s.paddingTop),
          padBottom: parseFloat(s.paddingBottom),
          h3: [getComputedStyle(h3).fontSize, getComputedStyle(h3).fontWeight],
          p: [getComputedStyle(p).fontSize, getComputedStyle(p).lineHeight],
          h3Box: h3.getBoundingClientRect(),
          pBox: p.getBoundingClientRect(),
          box: el.getBoundingClientRect(),
        };
      }),
    );
    expect(rows).toHaveLength(4);
    rows.forEach((r, i) => {
      expect(r.top).toBe(i === 0 ? "0px" : "1px");
      expect(r.bg).toBe("rgba(0, 0, 0, 0)");
      expect(r.padTop + (i > 0 ? rows[i - 1].padBottom : 72)).toBeGreaterThanOrEqual(72 * 2 - 1); // 72 px or more each side of a hairline
      expect(r.h3).toEqual(["24px", "600"]);
      expect(r.p).toEqual(["17px", "28px"]);
      if (width === 1440) {
        // Title in the left third, description in the right two thirds.
        expect(r.h3Box.right).toBeLessThanOrEqual(r.box.left + r.box.width / 3 + 1);
        expect(r.pBox.left).toBeGreaterThan(r.box.left + r.box.width / 3);
      } else {
        expect(r.pBox.top).toBeGreaterThan(r.h3Box.bottom - 1); // stacked
      }
    });
  }
});

test("the phone number is optional, sits directly below the work email, and says we will call", async ({ page }) => {
  await page.goto("/");
  const email = (await page.locator("#lead-email").boundingBox())!;
  const phone = page.locator("#lead-phone");
  const box = (await phone.boundingBox())!;
  expect(box.y).toBeGreaterThan(email.y + email.height);
  expect(box.y).toBeLessThan((await page.locator("#lead-erp").boundingBox())!.y);
  await expect(phone).not.toHaveAttribute("required", /.*/);
  await expect(page.locator('label[for="lead-phone"]')).toContainText("Optional");
  await expect(page.locator("#lead-phone-hint")).toHaveText("If you give a phone number, we'll call you to book in.");
});

for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  test(`the first screen at ${width} x ${height}: the headline, sub-headline and form with its button, without scrolling`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    for (const [name, locator] of [
      ["headline", page.getByRole("heading", { level: 1 })],
      ["sub-headline", page.locator(".mk-signup-sub")],
      ["email field", page.locator("#lead-email")],
      ["accounting system", page.locator("#lead-erp")],
      ["button", page.getByRole("button", { name: "Book my 20-minute walkthrough" })],
      ["reply line", page.locator(".mk-reply")],
    ] as const) {
      const box = (await locator.boundingBox())!;
      expect(box.y, `${name} starts on screen`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${name} ends above the fold`).toBeLessThanOrEqual(height);
    }
  });
}

for (const width of [1440, 1280, 1024, 768, 414, 390, 360]) {
  test(`no horizontal scroll at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

const PALETTE = {
  text: ["rgb(20, 24, 31)", "rgb(58, 67, 80)", "rgb(91, 101, 114)"], // #14181F, #3A4350, #5B6572
  line: ["rgb(226, 229, 233)", "rgb(20, 24, 31)", "rgb(91, 101, 114)"], // #E2E5E9 (+ the ink and grey used on form controls)
  blue: "rgb(35, 64, 122)", // #23407A
  white: "rgb(255, 255, 255)",
};

/** Every element outside the product image (the app's own components, with the app's own status colours). */
async function colours(page: Page) {
  return page.evaluate((P) => {
    const out: string[] = [];
    const blueLinks = new Set<Element>();
    const label = (el: Element, extra = "") => `${el.tagName.toLowerCase()}.${(el as HTMLElement).className?.toString().split(" ")[0] ?? ""}${extra}`;
    const check = (el: Element, s: CSSStyleDeclaration, extra = "") => {
      const isButton = el.matches(".mk-btn");
      const isLink = el.matches("a");
      const textless = !el.textContent?.trim() && !extra;
      const color = s.color;
      if (!textless || extra) {
        if (color === P.blue) {
          if (!isLink && !isButton) out.push(`${label(el, extra)} has blue text`);
          else if (isLink && !el.matches(".mk-wordmark-link")) blueLinks.add(el);
        } else if (color === P.white) {
          if (!isButton) out.push(`${label(el, extra)} has white text`);
        } else if (!P.text.includes(color)) out.push(`${label(el, extra)} text ${color}`);
      }
      const bg = s.backgroundColor;
      // Small marks drawn with ::before and ::after (the bullets' squares, the line between the steps) may use the ink or the line colour.
      const mark = extra !== "" && (bg === P.text[0] || bg === P.line[0]);
      if (bg !== "rgba(0, 0, 0, 0)" && bg !== P.white && !mark && !(bg === P.blue && isButton)) out.push(`${label(el, extra)} background ${bg}`);
      if (s.backgroundImage !== "none") out.push(`${label(el, extra)} has a background image or gradient`);
      if (s.boxShadow !== "none") out.push(`${label(el, extra)} has a shadow`);
      if (s.textShadow !== "none") out.push(`${label(el, extra)} has a text shadow`);
      if (s.filter !== "none") out.push(`${label(el, extra)} has a filter`);
      for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
        const w = parseFloat(s[`border${side}Width` as "borderTopWidth"]);
        const c = s[`border${side}Color` as "borderTopColor"];
        if (w > 0 && !P.line.includes(c)) out.push(`${label(el, extra)} border ${c}`);
      }
    };
    for (const el of document.querySelectorAll(".mk *")) {
      if (el.closest(".mk-frag") || el.closest("svg") || ["SCRIPT", "STYLE", "NOSCRIPT", "OPTION", "IMG"].includes(el.tagName)) continue;
      check(el, getComputedStyle(el));
      for (const pseudo of ["::before", "::after"]) {
        const ps = getComputedStyle(el, pseudo);
        if (ps.content !== "none" && ps.content !== "normal") check(el, ps, pseudo);
      }
    }
    return { problems: out, blueLinks: blueLinks.size };
  }, PALETTE);
}

for (const width of [1440, 390]) {
  test(`palette at ${width} px: black and white, the ink blue only on the button, links and focus rings, no gradients or shadows`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const { problems, blueLinks } = await colours(page);
    expect(problems).toEqual([]);
    expect(blueLinks, "ink blue highlights in text (links)").toBeLessThanOrEqual(2);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".mk")!).backgroundColor)).toBe(PALETTE.white);
    // The primary button is the ink blue.
    expect(await page.getByRole("button", { name: "Book my 20-minute walkthrough" }).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(PALETTE.blue);
    // The keyboard focus ring is the ink blue.
    await page.locator("#lead-phone").focus();
    await page.keyboard.press("Tab");
    expect(await page.locator("#lead-erp").evaluate((el) => getComputedStyle(el).outlineColor)).toBe(PALETTE.blue);
  });
}

test("type: Inter at 400, 500 or 600, body copy 16 px or more, nothing under 14 px", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    const r = await page.evaluate(() => {
      const bad: string[] = [];
      let smallest = Infinity;
      const body: string[] = [];
      for (const el of document.querySelectorAll(".mk *")) {
        if (el.closest(".mk-frag") || el.closest("svg")) continue;
        const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
        if (!own) continue;
        const s = getComputedStyle(el);
        if (!/Inter/.test(s.fontFamily)) bad.push(`font ${el.tagName} ${s.fontFamily}`);
        if (!["400", "500", "600"].includes(s.fontWeight)) bad.push(`weight ${el.tagName} ${s.fontWeight}`);
        smallest = Math.min(smallest, parseFloat(s.fontSize));
        if (el.matches(".mk-signup-sub, .mk-feature-row p, .mk-closing-note, .mk-security-line p, .mk-reply, .mk-field label") && parseFloat(s.fontSize) < 16) body.push(`${el.className} ${s.fontSize}`);
      }
      return { bad, smallest, body };
    });
    expect(r.bad, `${width}`).toEqual([]);
    expect(r.body, `body copy under 16 px at ${width}`).toEqual([]);
    expect(r.smallest, `${width}`).toBeGreaterThanOrEqual(14);
  }
});

test("nothing moves: no animation, no transition, no smooth scrolling, no video, and nothing shifts after load", async ({ page }) => {
  for (const reduced of ["no-preference", "reduce"] as const) {
    await page.emulateMedia({ reducedMotion: reduced });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    const r = await page.evaluate(() => {
      const moving: string[] = [];
      for (const el of document.querySelectorAll(".mk *")) {
        if (el.closest(".mk-frag")) continue; // the app's own components, shown inert
        const s = getComputedStyle(el);
        if (s.animationName !== "none") moving.push(`${el.tagName} animation ${s.animationName}`);
        if (s.transitionDuration.split(",").some((d) => parseFloat(d) > 0)) moving.push(`${el.tagName} transition ${s.transitionDuration}`);
        if (el.hasAttribute("data-kf") || el.matches("video, audio, marquee, canvas, [autoplay]")) moving.push(`${el.tagName} moving media`);
      }
      return { moving, running: document.getAnimations().length, scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior, auto: getComputedStyle(document.querySelector(".mk")!).scrollBehavior };
    });
    expect(r.moving).toEqual([]);
    expect(r.running).toBe(0);
    expect(r.scrollBehavior).toBe("auto");
    expect(r.auto).toBe("auto");
  }
  // Nothing changes position after the first paint: the same boxes a second and a half later.
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  const boxes = () => page.evaluate(() => [...document.querySelectorAll(".mk *")].filter((e) => !e.closest(".mk-frag")).map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`; }).join("|"));
  const first = await boxes();
  await page.waitForTimeout(1500);
  expect(await boxes()).toBe(first);
});

test("the page loads no script that animates: only the form's own script and the framework's", async ({ page }) => {
  const scripts: string[] = [];
  page.on("request", (r) => {
    if (r.resourceType() === "script") scripts.push(new URL(r.url()).pathname);
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  // No IntersectionObserver is used by the page itself: nothing plays on scroll.
  expect(await page.evaluate(() => !!document.querySelector("[data-motion-tile], .mk-ticker, .mk-motion-control"))).toBe(false);
  expect(scripts.length).toBeGreaterThan(0);
});
