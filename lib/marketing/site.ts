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
export const SITE_DESCRIPTION = "Clearpost reads supplier invoices, checks them against your records and queues them for approval before posting to Xero.";

/**
 * Claims that wait on a fact outside the code (docs/LANDING_REDESIGN.md section 5). Each is shown only when its flag
 * is exactly "true". The production build check (stage 5) fails if any of them is unset.
 */
export const MARKETING_FLAGS = ["MARKETING_LIVE_INTAKE", "MARKETING_ICO_REGISTERED", "MARKETING_PI_INSURANCE"] as const;
export type MarketingFlag = (typeof MARKETING_FLAGS)[number];

export function flagOn(flag: MarketingFlag, env: Record<string, string | undefined> = process.env): boolean {
  return env[flag] === "true";
}
