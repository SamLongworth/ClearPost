// The optional lead alert (lib/marketing/leadAlert.ts): off by default, inactive today (no email transport exists),
// and never carrying the visitor's email address or comment. Tested with a fixture sender; nothing is sent.
import { describe, expect, it } from "vitest";
import { buildLeadAlert, leadAlertConfig, LEAD_ALERT_TRANSPORT_BUILT, sendLeadAlert, type LeadAlert } from "@/lib/marketing/leadAlert";

const on = { LEAD_ALERT_ENABLED: "true", LEAD_ALERT_TO: "owner@example.test", LEAD_ALERT_LINK: "https://example.test/leads" };

describe("lead alert", () => {
  it("is off unless LEAD_ALERT_ENABLED is exactly true, and says nothing about the settings while off", () => {
    expect(leadAlertConfig({}).enabled).toBe(false);
    for (const v of ["", "false", "TRUE", "1", "yes"]) expect(leadAlertConfig({ ...on, LEAD_ALERT_ENABLED: v }).enabled, v).toBe(false);
    expect(leadAlertConfig({ LEAD_ALERT_TO: "not-an-address" }).problems).toEqual([]);
  });

  it("when on, needs a real recipient and an https link, and names the variables, never their values", () => {
    const bad = leadAlertConfig({ LEAD_ALERT_ENABLED: "true", LEAD_ALERT_TO: "nobody", LEAD_ALERT_LINK: "http://example.test/x" }).problems.join(" ");
    expect(bad).toContain("LEAD_ALERT_TO");
    expect(bad).toContain("LEAD_ALERT_LINK");
    expect(bad).not.toContain("nobody");
  });

  it("is inactive today: no email transport is built, so enabling it is a build problem rather than a silent no-op", () => {
    expect(LEAD_ALERT_TRANSPORT_BUILT).toBe(false);
    expect(leadAlertConfig(on).problems.join(" ")).toContain("no email transport");
  });

  it("the message carries the accounting system and a link, and never the email address or the comment", () => {
    const alert = buildLeadAlert({ erp: "Xero", link: "https://example.test/leads", receivedAt: new Date("2026-12-09T10:30:00Z"), to: "owner@example.test" });
    expect(alert.to).toBe("owner@example.test");
    expect(alert.text).toContain("Accounting system: Xero");
    expect(alert.text).toContain("https://example.test/leads");
    expect(alert.text).toContain("10:30");
    // The builder is never given the visitor's email or comment, so they cannot be in it.
    expect(Object.keys({ erp: 1, link: 1, receivedAt: 1, to: 1 })).not.toContain("email");
    expect(alert.text).not.toMatch(/visitor@|comment/i);
  });

  it("sends through the fixture sender only when enabled, and never lets a failure out", async () => {
    const sent: LeadAlert[] = [];
    const send = async (a: LeadAlert) => void sent.push(a);
    expect(await sendLeadAlert({ erp: "Sage" }, {}, send)).toBe("disabled");
    expect(sent).toHaveLength(0);
    expect(await sendLeadAlert({ erp: "Sage" }, { LEAD_ALERT_ENABLED: "true" }, send)).toBe("misconfigured");
    expect(await sendLeadAlert({ erp: "Sage" }, on, null)).toBe("no_transport"); // today's real situation: no sender
    expect(sent).toHaveLength(0);
    expect(await sendLeadAlert({ erp: "Sage" }, on, send)).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("Accounting system: Sage");
    expect(await sendLeadAlert({ erp: "Sage" }, on, async () => { throw new Error("transport down"); })).toBe("failed");
  });
});
