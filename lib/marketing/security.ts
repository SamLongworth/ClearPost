// The page's one security line (docs/LANDING_PAGE_SPEC.md section 5). Every clause is in docs/landing-claims.md,
// "Ticker and security claims", with the database rule and the test behind it. "Stored in the UK" is not here until
// the hosted region is confirmed; the last two clauses are facts about the company and show only when their flag is
// "true".
import { flagOn } from "./site";

export const SECURITY_BASE = "Two-step verification for every user, each client's data kept separate, and an append-only audit log of every action.";

export function securityLine(env: Record<string, string | undefined> = process.env): string {
  return [
    SECURITY_BASE,
    flagOn("MARKETING_ICO_REGISTERED", env) ? "Registered with the Information Commissioner's Office." : "",
    flagOn("MARKETING_PI_INSURANCE", env) ? "Professional indemnity insurance held." : "",
  ]
    .filter(Boolean)
    .join(" ");
}
