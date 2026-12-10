// Stage E: the getting-started checklist, the organisation settings form, and the Activity log's lines.
import { describe, expect, it } from "vitest";
import { activityLine, ACTIVITY_FILTERS } from "@/modules/ap/activity";
import { onboardingSteps } from "@/modules/onboarding/checklist";
import { parseOrgSettings } from "@/modules/settings/orgSettings";

const facts = { xeroConnected: false, staffCount: 3, staffWithoutTwoStep: 2, approverCount: 1, emailsReceived: 0, invoicesApproved: 0 };

describe("getting started", () => {
  it("lists the five steps in order, none done for a new organisation", () => {
    const steps = onboardingSteps(facts);
    expect(steps.map((s) => s.key)).toEqual(["xero", "two_step", "approvers", "email", "first_approval"]);
    expect(steps.every((s) => !s.done)).toBe(true);
    expect(steps[1].detail).toContain("2 of 3 people have not set it up yet");
    expect(steps[2].detail).toContain("Nobody may approve an invoice they uploaded or coded");
  });
  it("marks each step done from the facts, and two approvers are needed", () => {
    const steps = onboardingSteps({ xeroConnected: true, staffCount: 2, staffWithoutTwoStep: 0, approverCount: 2, emailsReceived: 4, invoicesApproved: 1 });
    expect(steps.every((s) => s.done)).toBe(true);
    expect(onboardingSteps({ ...facts, approverCount: 1 })[2].done).toBe(false);
  });
});

describe("organisation settings", () => {
  it("accepts whole numbers in range", () => {
    expect(parseOrgSettings("14", "85")).toEqual({ ok: true, retentionDays: 14, readyConfidence: 85 });
    expect(parseOrgSettings(" 365 ", "100")).toMatchObject({ ok: true, retentionDays: 365 });
  });
  it.each([
    ["0", "90"], ["366", "90"], ["7.5", "90"], ["-1", "90"], ["", "90"], ["7", "49"], ["7", "101"], ["7", "ninety"], [null, "90"],
  ])("refuses retention %s with confidence %s", (r, c) => {
    expect(parseOrgSettings(r, c).ok).toBe(false);
  });
});

describe("the Activity log", () => {
  it("shows an event's own summary, else a fixed label, never raw detail", () => {
    expect(activityLine({ event_type: "email.dropped", detail: { summary: "Email dropped: over the hourly limit." } })).toBe("Email dropped: over the hourly limit.");
    expect(activityLine({ event_type: "email.received", detail: null })).toBe("Email received");
    expect(activityLine({ event_type: "settings.changed", detail: {} })).toBe("Settings changed");
    expect(activityLine({ event_type: "invoice.approved", detail: { summary: 42 } })).toBe("Approved");
    expect(activityLine({ event_type: "something.new", detail: null })).toBe("something.new");
  });
  it("filters by the event's family", () => {
    expect(ACTIVITY_FILTERS.map((f) => f.prefix)).toEqual([null, "invoice.", "email.", "xero.", "settings."]);
  });
});
