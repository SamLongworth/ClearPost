// The security section's facts (docs/LANDING_REDESIGN.md section 2). Each one is in docs/landing-claims.md, "Ticker
// and security claims", with the database rule and the test behind it. "Stored in the UK" is not here until the
// hosted region is confirmed; the last two are facts about the company and show only when their flag is "true".
import { flagOn, type MarketingFlag } from "./site";

export const SECURITY_FACTS: { title: string; body: string; flag?: MarketingFlag }[] = [
  { title: "Two-step verification for every user.", body: "Admins, approvers, viewers and budget holders. The database refuses their reads and writes without it." },
  { title: "Nothing posts without a named approver.", body: "Approval is enforced in the database as well as on screen." },
  { title: "Separation of duties.", body: "Whoever uploaded an invoice, changed its coding or verified its bank details can't approve it." },
  { title: "Changed bank details are held.", body: "An invoice whose bank details differ from those on file can't be approved until an admin confirms them." },
  { title: "Every action logged.", body: "An append-only audit log records who did what, to the second, and can't be edited or deleted." },
  { title: "Each client's data kept separate.", body: "Row-level security in the database, tested for every table." },
  { title: "Bank details encrypted.", body: "Stored only as ciphertext." },
  { title: "ICO registered.", body: "Registered with the Information Commissioner's Office.", flag: "MARKETING_ICO_REGISTERED" },
  { title: "Professional indemnity insurance.", body: "Held for the service we provide.", flag: "MARKETING_PI_INSURANCE" },
];

export function securityFacts(env: Record<string, string | undefined> = process.env) {
  return SECURITY_FACTS.filter((f) => !f.flag || flagOn(f.flag, env));
}
