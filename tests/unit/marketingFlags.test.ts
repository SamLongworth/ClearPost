// Flagged claims (docs/LANDING_REDESIGN.md section 5): shown only when the flag is exactly "true".
import { describe, expect, it } from "vitest";
import { flagOn, MARKETING_FLAGS } from "@/lib/marketing/site";
import { tickerItems } from "@/lib/marketing/ticker";

describe("marketing flags", () => {
  it("are the three agreed flags", () => {
    expect([...MARKETING_FLAGS]).toEqual(["MARKETING_LIVE_INTAKE", "MARKETING_ICO_REGISTERED", "MARKETING_PI_INSURANCE"]);
  });

  it("count as on only for the exact string true", () => {
    expect(flagOn("MARKETING_ICO_REGISTERED", { MARKETING_ICO_REGISTERED: "true" })).toBe(true);
    for (const v of [undefined, "", "TRUE", "1", "yes", "false"]) expect(flagOn("MARKETING_ICO_REGISTERED", { MARKETING_ICO_REGISTERED: v })).toBe(false);
  });

  it("add the ICO and insurance facts to the ticker only when on", () => {
    const off = tickerItems({});
    expect(off).not.toContain("ICO registered");
    expect(off).not.toContain("Professional indemnity insurance");
    expect(off).toHaveLength(8);
    const on = tickerItems({ MARKETING_ICO_REGISTERED: "true", MARKETING_PI_INSURANCE: "true" });
    expect(on.slice(-2)).toEqual(["ICO registered", "Professional indemnity insurance"]);
  });

  it("never put \"Stored in the UK\" on the ticker until the hosted region is confirmed", () => {
    expect(tickerItems({ MARKETING_ICO_REGISTERED: "true", MARKETING_PI_INSURANCE: "true" }).join(" ")).not.toMatch(/UK/);
  });
});

import { securityFacts } from "@/lib/marketing/security";

describe("security facts", () => {
  it("show the company facts only when their flags are on, and never a storage location", () => {
    const off = securityFacts({}).map((f) => f.title);
    expect(off).toHaveLength(7);
    expect(off.join(" ")).not.toMatch(/ICO|indemnity|UK/);
    const on = securityFacts({ MARKETING_ICO_REGISTERED: "true", MARKETING_PI_INSURANCE: "true" }).map((f) => f.title);
    expect(on.slice(-2)).toEqual(["ICO registered.", "Professional indemnity insurance."]);
  });
});
