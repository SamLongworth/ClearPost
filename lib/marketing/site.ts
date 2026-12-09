// Marketing site constants. Details the owner has not supplied yet are placeholders in [[double brackets]]:
// the production build check (stage 7) fails when MARKETING_PUBLISHED=true and any [[...]] is still rendered.
// Never invent these values; the owner supplies them.

export const PLACEHOLDERS = {
  companyName: "[[COMPANY_NAME]]",
  companyNumber: "[[COMPANY_NUMBER]]",
  registeredOffice: "[[REGISTERED_OFFICE]]",
  contactEmail: "[[CONTACT_EMAIL]]",
  icoNumber: "[[ICO_NUMBER]]",
} as const;

/** The public site is served only when MARKETING_PUBLISHED is exactly "true". Otherwise: a noindex holding page. */
export function marketingPublished(env: Record<string, string | undefined> = process.env): boolean {
  return env.MARKETING_PUBLISHED === "true";
}

export const SITE_TITLE = "Clearpost | Supplier invoice automation for Xero";
export const SITE_DESCRIPTION = "Clearpost collects supplier invoices from your mailbox, checks each one and sends it to an approver before it reaches Xero.";

/**
 * Claims that wait on a fact outside the code (docs/LANDING_REDESIGN.md section 5). Each is shown only when its flag
 * is exactly "true". The production build check (stage 5) fails if any of them is unset.
 */
export const MARKETING_FLAGS = ["MARKETING_LIVE_INTAKE", "MARKETING_ICO_REGISTERED", "MARKETING_PI_INSURANCE"] as const;
export type MarketingFlag = (typeof MARKETING_FLAGS)[number];

export function flagOn(flag: MarketingFlag, env: Record<string, string | undefined> = process.env): boolean {
  return env[flag] === "true";
}

/*
  The simplified page's flags (docs/LANDING_PAGE_SPEC.md section 9). Unlike the three above, these have a default:
  unset means "false".
    - MARKETING_CLAIMS_VERIFIED: the owner sets it to "true" at launch, once every claim on the page has been
      checked (docs/landing-claims.md). A production build refuses to run without it; staging ignores it.
    - MARKETING_PROOF_QUOTE_ENABLED and MARKETING_GUARANTEE_ENABLED: optional blocks that render nothing unless
      the flag is "true" and the owner has written the content below.
*/
export const CLAIMS_FLAG = "MARKETING_CLAIMS_VERIFIED";
export const OPTIONAL_BLOCK_FLAGS = ["MARKETING_PROOF_QUOTE_ENABLED", "MARKETING_GUARANTEE_ENABLED"] as const;

export function claimsVerified(env: Record<string, string | undefined> = process.env): boolean {
  return env[CLAIMS_FLAG] === "true";
}

/** A first client's quote, with their written consent. Left empty on purpose: never invented. */
export const PROOF_QUOTE = { text: "", name: "", role: "", company: "" };
/** The guarantee line, once the owner has decided one. Left empty on purpose: not written for them. */
export const GUARANTEE_TEXT = "";

export const proofQuoteWritten = () => Object.values(PROOF_QUOTE).every((v) => v.trim().length > 0);
export const guaranteeWritten = () => GUARANTEE_TEXT.trim().length > 0;

/** Shown only when the flag is "true" and the content exists, so turning a flag on early shows nothing half-made. */
export function proofQuoteShown(env: Record<string, string | undefined> = process.env): boolean {
  return env.MARKETING_PROOF_QUOTE_ENABLED === "true" && proofQuoteWritten();
}
export function guaranteeShown(env: Record<string, string | undefined> = process.env): boolean {
  return env.MARKETING_GUARANTEE_ENABLED === "true" && guaranteeWritten();
}
