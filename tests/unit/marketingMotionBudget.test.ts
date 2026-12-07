// The features animations' client JavaScript stays under 3 kB gzipped (scripts/motion-size.mjs measures it).
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("animation JavaScript budget", () => {
  it("is under 3 kB gzipped", () => {
    const out = execFileSync("node", ["scripts/motion-size.mjs"], { encoding: "utf8" });
    const bytes = Number(out.match(/(\d+) bytes gzipped/)?.[1]);
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThan(3 * 1024);
  });
});
