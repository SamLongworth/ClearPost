// Review Tier 2, T2.5: a worker claims only jobs that can finish before its function is stopped.
import { describe, expect, it } from "vitest";
import { functionEndsAt, longestJobMs, typesThatFit } from "@/lib/jobs/durations";

const ALL = ["invoice.extract", "invoice.check", "invoice.post", "email.deliver", "notify.send"];
describe("which jobs fit", () => {
  it("with plenty of time, every type (no filter)", () => expect(typesThatFit(10 * 60_000, ALL)).toBeNull());
  it("with a minute left, only quick jobs", () => expect(typesThatFit(60_000, ALL)).toEqual(["email.deliver", "notify.send"]));
  it("with very little time, nothing", () => expect(typesThatFit(10_000, ALL)).toEqual([]));
  it("an invoice read needs room for two AI calls", () => expect(longestJobMs("invoice.extract")).toBeGreaterThanOrEqual(240_000));
  it("a 300-second function started now ends a little before 300 seconds", () => expect(functionEndsAt(1_000_000, 300)).toBe(1_000_000 + 295_000));
});
