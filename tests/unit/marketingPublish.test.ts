// The production check for the marketing site and the staging draft notice (lib/marketing/publish.ts).
import { describe, expect, it } from "vitest";
import { draftNotes, indexable, isStaging, marketingEnvProblems, placeholdersIn, productionMarketingProblems } from "@/lib/marketing/publish";
import { PRIVACY_DRAFT } from "@/lib/marketing/privacy";

const ready = {
  MARKETING_PUBLISHED: "true",
  MARKETING_LIVE_INTAKE: "false",
  MARKETING_ICO_REGISTERED: "true",
  MARKETING_PI_INSURANCE: "false",
  MARKETING_CLAIMS_VERIFIED: "true",
  MARKETING_LEAD_SECRET: "x".repeat(40),
  NEXT_PUBLIC_SITE_URL: "https://www.example.test",
};

describe("marketing publish check", () => {
  it("finds every double-bracket placeholder, once per file, and ignores prose about them", () => {
    const found = placeholdersIn([
      { path: "a.tsx", text: "Company [[COMPANY_NAME]], again [[COMPANY_NAME]], number [[COMPANY_NUMBER]]" },
      { path: "b.ts", text: "// placeholders look like [[...]] or [[double brackets]]" },
    ]);
    expect(found).toEqual(["a.tsx: [[COMPANY_NAME]]", "a.tsx: [[COMPANY_NUMBER]]"]);
  });

  it("production: placeholders and the privacy draft are refused, with the files named", () => {
    const problems = productionMarketingProblems(ready, [{ path: "components/marketing/SiteFooter.tsx", text: "[[ICO_NUMBER]]" }]);
    expect(problems.join("\n")).toContain("components/marketing/SiteFooter.tsx: [[ICO_NUMBER]]");
    expect(problems.some((p) => p.includes("PRIVACY_DRAFT"))).toBe(PRIVACY_DRAFT);
  });

  it("production with everything done passes (once the privacy policy is approved)", () => {
    const problems = productionMarketingProblems(ready, [{ path: "x.tsx", text: "Clearpost Ltd" }]);
    expect(problems).toEqual(PRIVACY_DRAFT ? [expect.stringContaining("PRIVACY_DRAFT")] : []);
  });

  it("production refuses to build unless MARKETING_CLAIMS_VERIFIED is exactly true; the owner sets it at launch", () => {
    for (const v of [undefined, "", "false", "TRUE", "1", "yes"]) {
      const problems = marketingEnvProblems({ ...ready, MARKETING_CLAIMS_VERIFIED: v });
      expect(problems.some((p) => p.includes("MARKETING_CLAIMS_VERIFIED")), String(v)).toBe(true);
    }
    expect(marketingEnvProblems(ready)).toEqual([]);
  });

  it("the proof quote and the guarantee are optional (unset is off), but cannot be switched on while empty", () => {
    expect(marketingEnvProblems({ ...ready, MARKETING_PROOF_QUOTE_ENABLED: undefined, MARKETING_GUARANTEE_ENABLED: "false" })).toEqual([]);
    expect(marketingEnvProblems({ ...ready, MARKETING_PROOF_QUOTE_ENABLED: "true" }).join(" ")).toContain("PROOF_QUOTE");
    expect(marketingEnvProblems({ ...ready, MARKETING_GUARANTEE_ENABLED: "true" }).join(" ")).toContain("GUARANTEE_TEXT");
    expect(marketingEnvProblems({ ...ready, MARKETING_GUARANTEE_ENABLED: "yes" }).join(" ")).toContain("MARKETING_GUARANTEE_ENABLED");
  });

  it("the lead alert is off by default; switched on it needs a recipient and a link, and no transport exists yet", () => {
    expect(marketingEnvProblems({ ...ready, LEAD_ALERT_ENABLED: "false" })).toEqual([]);
    const on = marketingEnvProblems({ ...ready, LEAD_ALERT_ENABLED: "true" }).join(" ");
    expect(on).toContain("LEAD_ALERT_TO");
    expect(on).toContain("LEAD_ALERT_LINK");
    expect(on).toContain("no email transport");
  });

  it("the staging notice lists what is still draft, in plain words", () => {
    const notes = draftNotes({ MARKETING_LIVE_INTAKE: "false" });
    expect(notes).toContain("company details are placeholders");
    expect(notes.join(" ")).toContain("MARKETING_ICO_REGISTERED, MARKETING_PI_INSURANCE");
    expect(notes.join(" ")).not.toContain("MARKETING_LIVE_INTAKE");
    expect(notes.join(" ")).toContain("MARKETING_LEAD_SECRET");
  });

  it("staging is never indexed; production is, once published", () => {
    expect(indexable({ MARKETING_PUBLISHED: "true", CLEARPOST_ENV: "staging" })).toBe(false);
    expect(indexable({ MARKETING_PUBLISHED: "true", CLEARPOST_ENV: "production" })).toBe(true);
    expect(indexable({ MARKETING_PUBLISHED: "false", CLEARPOST_ENV: "production" })).toBe(false);
    expect(isStaging({ CLEARPOST_ENV: "staging" })).toBe(true);
    expect(isStaging({ CLEARPOST_ENV: "production" })).toBe(false);
  });
});
