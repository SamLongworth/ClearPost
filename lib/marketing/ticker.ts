// The ticker's facts (docs/LANDING_REDESIGN.md section 4). Every one is in docs/landing-claims.md, "Ticker and
// security claims", with the database rule and test behind it; the last two are facts about the company and show
// only when their flag is "true".
import { flagOn, type MarketingFlag } from "./site";

export const TICKER_FACTS: { text: string; flag?: MarketingFlag }[] = [
  { text: "Two-step verification for every user" },
  { text: "Nothing posts without a named approver" },
  { text: "Append-only audit log, to the second" },
  { text: "Approval enforced in the database as well as on screen" },
  { text: "Uploaders can't approve their own invoices" },
  { text: "Five checks on every invoice" },
  { text: "Each client's data kept separate" },
  { text: "Bank details stored encrypted" },
  { text: "ICO registered", flag: "MARKETING_ICO_REGISTERED" },
  { text: "Professional indemnity insurance", flag: "MARKETING_PI_INSURANCE" },
];

export function tickerItems(env: Record<string, string | undefined> = process.env): string[] {
  return TICKER_FACTS.filter((f) => !f.flag || flagOn(f.flag, env)).map((f) => f.text);
}
