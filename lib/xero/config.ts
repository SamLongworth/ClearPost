// Endpoints and scopes from Xero's developer documentation (checked 2026-12-01):
// https://developer.xero.com/documentation/guides/oauth2/auth-flow/
// https://developer.xero.com/documentation/guides/oauth2/scopes/

export const XERO_AUTHORIZE_URL = "https://login.xero.com/identity/connect/authorize";
export const XERO_TOKEN_URL = "https://identity.xero.com/connect/token";
export const XERO_REVOCATION_URL = "https://identity.xero.com/connect/revocation";
export const XERO_CONNECTIONS_URL = "https://api.xero.com/connections";
export const XERO_API_BASE = "https://api.xero.com/api.xro/2.0";

/**
 * Least privilege for the AP module, using the granular scopes Xero assigns to new apps
 * since March 2026 (the broad accounting.transactions scope is deprecated):
 *  - accounting.invoices       create draft ACCPAY bills and supplier credit notes (Week 3), read bill history for coding
 *  - accounting.attachments    attach the invoice PDF to the bill (Week 3)
 *  - accounting.contacts.read  read suppliers
 *  - accounting.settings.read  read Accounts (nominal codes), TaxRates, TrackingCategories
 *  - offline_access            refresh token, so syncing works without the user present
 * Requested now so a pilot client consents once rather than again in Week 3.
 */
export const XERO_SCOPES = [
  "offline_access",
  "accounting.invoices",
  "accounting.attachments",
  "accounting.contacts.read",
  "accounting.settings.read",
] as const;

export type XeroConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  usePkce: boolean;
  maxConnections: number;
};

export function xeroConfigFromEnv(): XeroConfig {
  const clientId = process.env.XERO_CLIENT_ID;
  const clientSecret = process.env.XERO_CLIENT_SECRET;
  const redirectUri = process.env.XERO_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error("Xero is not configured. Set XERO_CLIENT_ID, XERO_CLIENT_SECRET and XERO_REDIRECT_URI.");
  }
  const max = Number(process.env.XERO_MAX_CONNECTIONS ?? "5");
  return {
    clientId,
    clientSecret,
    redirectUri,
    usePkce: process.env.XERO_USE_PKCE === "true",
    maxConnections: Number.isInteger(max) && max > 0 ? max : 5,
  };
}
