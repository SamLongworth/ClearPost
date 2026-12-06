// The product screenshots: every one has its size in the manifest (CSS pixels), and its file is exactly 2x that, so
// the sizes the page declares match the files and nothing shifts as they load.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { SHOTS, type ShotName } from "@/lib/marketing/product";

describe("marketing product screenshots", () => {
  const names = Object.keys(SHOTS) as ShotName[];

  it("has the six screenshots", () => {
    expect(names.sort()).toEqual(["approval-bar", "bank-details", "checks", "invoice-detail", "portal", "review-queue"]);
  });

  it.each(names)("%s: the file is 2x the declared size", async (name) => {
    const s = SHOTS[name];
    const meta = await sharp(readFileSync(join("public", s.src))).metadata();
    expect(meta.width).toBe(s.width * 2);
    expect(Math.abs(meta.height! - s.height * 2)).toBeLessThanOrEqual(1);
  });

  it("text stays at least as big as the app draws it: the detail screenshot is 1040 wide, the width of its frame", () => {
    expect(SHOTS["invoice-detail"].width).toBe(1040);
  });
});
