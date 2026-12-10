// Flagged claims (docs/LANDING_PAGE_SPEC.md section 9): shown only when the flag is exactly "true".
import { describe, expect, it } from "vitest";
import { securityLine, SECURITY_BASE } from "@/lib/marketing/security";
import {
  claimsVerified,
  guaranteeShown,
  guaranteeWritten,
  flagOn,
  MARKETING_FLAGS,
  OPTIONAL_BLOCK_FLAGS,
  proofQuoteShown,
  proofQuoteWritten,
} from "@/lib/marketing/site";

describe("marketing flags", () => {
  it("are the three agreed flags", () => {
    expect([...MARKETING_FLAGS]).toEqual(["MARKETING_LIVE_INTAKE", "MARKETING_ICO_REGISTERED", "MARKETING_PI_INSURANCE"]);
  });

  it("count as on only for the exact string true", () => {
    expect(flagOn("MARKETING_ICO_REGISTERED", { MARKETING_ICO_REGISTERED: "true" })).toBe(true);
    for (const v of [undefined, "", "TRUE", "1", "yes", "false"]) expect(flagOn("MARKETING_ICO_REGISTERED", { MARKETING_ICO_REGISTERED: v })).toBe(false);
  });

  it("has a claims switch that defaults to off", () => {
    expect(claimsVerified({})).toBe(false);
    expect(claimsVerified({ MARKETING_CLAIMS_VERIFIED: "true" })).toBe(true);
    for (const v of ["", "TRUE", "1", "yes", "false"]) expect(claimsVerified({ MARKETING_CLAIMS_VERIFIED: v })).toBe(false);
  });
});

describe("the security line", () => {
  it("adds the ICO and insurance facts only when their flags are on, and never a storage location", () => {
    expect(securityLine({})).toBe(SECURITY_BASE);
    expect(securityLine({})).not.toMatch(/ICO|Information Commissioner|indemnity|UK/);
    const on = securityLine({ MARKETING_ICO_REGISTERED: "true", MARKETING_PI_INSURANCE: "true" });
    expect(on).toContain("Information Commissioner");
    expect(on).toContain("Professional indemnity insurance");
    expect(on).not.toMatch(/UK|stored in/i);
  });
});

describe("the optional blocks (proof quote, guarantee)", () => {
  it("are listed, off by default, and show nothing while their content is unwritten, even when the flag is on", () => {
    expect([...OPTIONAL_BLOCK_FLAGS]).toEqual(["MARKETING_PROOF_QUOTE_ENABLED", "MARKETING_GUARANTEE_ENABLED"]);
    // Nothing has been written for them (no invented quote, no guarantee text), so they cannot render.
    expect(proofQuoteWritten()).toBe(false);
    expect(guaranteeWritten()).toBe(false);
    expect(proofQuoteShown({})).toBe(false);
    expect(guaranteeShown({})).toBe(false);
    expect(proofQuoteShown({ MARKETING_PROOF_QUOTE_ENABLED: "true" })).toBe(false);
    expect(guaranteeShown({ MARKETING_GUARANTEE_ENABLED: "true" })).toBe(false);
  });
});
