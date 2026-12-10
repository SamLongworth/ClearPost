import { describe, expect, it } from "vitest";
import { backoffMs, BASE_DELAY_MS, decideFailure, MAX_DELAY_MS } from "@/lib/jobs/policy";
import { RateLimitError, ReauthRequiredError, TransientXeroError, XeroWaitError } from "@/lib/xero/errors";

const now = new Date("2026-12-01T10:00:00Z");
const noJitter = () => 0;

describe("backoff", () => {
  it("doubles from 30 seconds and caps at an hour", () => {
    expect(backoffMs(1, noJitter)).toBe(BASE_DELAY_MS);
    expect(backoffMs(2, noJitter)).toBe(BASE_DELAY_MS * 2);
    expect(backoffMs(5, noJitter)).toBe(BASE_DELAY_MS * 16);
    expect(backoffMs(30, noJitter)).toBe(MAX_DELAY_MS);
  });
  it("adds at most 10% jitter", () => {
    expect(backoffMs(1, () => 1)).toBe(BASE_DELAY_MS * 1.1);
  });
});

describe("decideFailure", () => {
  it("waits exactly Retry-After on a rate limit and does not use up an attempt", () => {
    const d = decideFailure({ attempts: 3, max_attempts: 8 }, new RateLimitError(37), now, noJitter);
    expect(d).toEqual({ status: "queued", runAfter: new Date(now.getTime() + 37_000), attempts: 2 });
  });
  it("stops at once when Xero needs reconnecting", () => {
    expect(decideFailure({ attempts: 1, max_attempts: 8 }, new ReauthRequiredError(), now).status).toBe("dead");
  });
  it("retries transient failures with backoff", () => {
    const d = decideFailure({ attempts: 2, max_attempts: 8 }, new TransientXeroError("x"), now, noJitter);
    expect(d).toEqual({ status: "queued", runAfter: new Date(now.getTime() + BASE_DELAY_MS * 2), attempts: 2 });
  });
  it("dead-letters after the last attempt", () => {
    expect(decideFailure({ attempts: 8, max_attempts: 8 }, new Error("boom"), now).status).toBe("dead");
  });
  it("waits for a person (Xero disconnected while posting) without using an attempt, even on the last one", () => {
    const d = decideFailure({ attempts: 8, max_attempts: 8 }, new XeroWaitError("Waiting for Xero.", 3600), now);
    expect(d).toEqual({ status: "queued", runAfter: new Date(now.getTime() + 3_600_000), attempts: 7 });
  });
});
