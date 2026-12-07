// Copy rules for the marketing site (docs/LANDING_PAGE_SPEC.md section 0.2), checked on the files that hold its
// words: no em dashes, no exclamation marks, none of the banned words, and the check hash links round-trip.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECKS, checkFromHash, hashForCheck } from "@/lib/marketing/checks";

const FILES = [
  ...readdirSync("components/marketing").filter((f) => f.endsWith(".tsx")).map((f) => join("components/marketing", f)),
  ...readdirSync("components/marketing/fragments").filter((f) => f.endsWith(".tsx")).map((f) => join("components/marketing/fragments", f)),
  "lib/marketing/fixtures.ts",
  "lib/marketing/checks.ts",
];
const BANNED = [
  "ai-powered", "revolutionise", "revolutionize", "seamless", "effortless", "unlock", "supercharge", "game-changing",
  "next-generation", "cutting-edge", "bank-grade", "military-grade", "leverage", "streamline", "in minutes",
];

/** Text a visitor can read: string literals and JSX text, not code. Rough, but enough for these rules. */
function words(file: string): string {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*") && !l.trim().startsWith("/*") && !l.trim().startsWith("{/*"))
    .join("\n");
}

describe("marketing copy", () => {
  it.each(FILES)("%s has no em dash, exclamation mark in text, or banned word", (file) => {
    const text = words(file);
    expect(text).not.toContain("—");
    expect(text).not.toMatch(/[A-Za-z]!(?!=)\s*["'<`]/); // "word!" in a string or JSX text, not `!==` or non-null `!`
    const lower = text.toLowerCase();
    for (const b of BANNED) expect(lower, `banned: ${b}`).not.toContain(b);
  });

  it("every check has a unique slug and its hash round-trips", () => {
    expect(new Set(CHECKS.map((c) => c.slug)).size).toBe(5);
    CHECKS.forEach((_, i) => expect(checkFromHash(hashForCheck(i))).toBe(i));
    expect(checkFromHash("#check-nope")).toBeNull();
    expect(checkFromHash("#security")).toBeNull();
  });
});
