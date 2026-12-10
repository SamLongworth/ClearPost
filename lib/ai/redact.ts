// Finds and removes bank details written inside free text (payment terms, addresses, line descriptions),
// so they never sit in readable columns. Bank details belong only in the encrypted bank fields.

const PATTERNS: RegExp[] = [
  // "Sort code 20-45-17", "S/C: 204517"
  /\b(?:sort\s*code|sortcode|s\/c)\b\s*[:.\-]?\s*\d{2}[\s-]?\d{2}[\s-]?\d{2}/gi,
  // "Account no. 63820419", "A/C 6382 0419", "Acc number: 63820419"
  /\b(?:account|acct|acc|a\/c)\b(?:\s*(?:no\.?|number|num|#))?\s*[:.\-#]?\s*\d(?:[\s-]?\d){5,9}/gi,
  // IBAN: country code, check digits, then 10 to 30 letters or digits (optionally in groups of four)
  /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g,
];

export const REDACTED = "[bank details removed]";

export function containsBankText(s: string | null): boolean {
  if (!s) return false;
  return PATTERNS.some((p) => {
    p.lastIndex = 0;
    return p.test(s);
  });
}

export function redactBankText(s: string | null): string | null {
  if (!s) return s;
  let out = s;
  for (const p of PATTERNS) {
    p.lastIndex = 0;
    out = out.replace(p, REDACTED);
  }
  return out;
}
