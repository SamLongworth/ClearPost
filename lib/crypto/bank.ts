import { AiConfigError } from "../ai/errors.ts";
import { createHmac } from "node:crypto";

/*
  Bank details are never stored in readable form. For each set of details we keep:
    - ciphertext (AES-256-GCM via secretBox, versioned keys) so a human can be shown them if ever needed
    - a keyed HMAC-SHA256 of the NORMALISED details, so two sets can be compared without decrypting
    - a masked display string for the UI
  The hash is keyed (BANK_HASH_KEY) because bank numbers are low-entropy: a plain SHA-256 of a sort code and
  account number could be brute-forced from a leaked table in moments.
*/

export type BankInput = { sort_code: string | null; account_number: string | null; iban: string | null };
export const BANK_HASH_KEY_VERSION = 1;

const digits = (s: string) => s.replace(/\D/g, "");

export type NormalisedBank = { key: string; display: string };

/** Spaces and hyphens do not matter: "99-01-04" and "990104" are the same sort code. */
export function normaliseBank(b: BankInput): NormalisedBank | null {
  const sort = b.sort_code ? digits(b.sort_code) : "";
  let acc = b.account_number ? digits(b.account_number) : "";
  const iban = b.iban ? b.iban.replace(/\s/g, "").toUpperCase() : "";

  if (sort.length === 6 && acc.length >= 6 && acc.length <= 8) {
    acc = acc.padStart(8, "0"); // UK account numbers are 8 digits; shorter ones are printed without leading zeros
    return { key: `uk:${sort}:${acc}`, display: `Sort code ${sort.slice(0, 2)}-${sort.slice(2, 4)}-${sort.slice(4)}, account ending ${acc.slice(-4)}` };
  }
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return { key: `iban:${iban}`, display: `IBAN ending ${iban.slice(-4)}` };
  if (acc.length >= 6) return { key: `acc:${acc}`, display: `Account ending ${acc.slice(-4)}` };
  return null;
}

export function hashBank(key: string, hmacKey: Buffer): string {
  return createHmac("sha256", hmacKey).update(key).digest("base64url");
}

/** BANK_HASH_KEY: 32 random bytes, base64. The error names the variable, never a value. */
export function bankHashKeyFromEnv(env: Record<string, string | undefined> = process.env): Buffer {
  const raw = env.BANK_HASH_KEY?.trim();
  const key = raw ? Buffer.from(raw, "base64") : null;
  // A configuration error: the job waits for it to be fixed (without using up attempts) and its message names the variable.
  if (!key || key.length !== 32) throw new AiConfigError("BANK_HASH_KEY is missing or is not 32 bytes of base64. Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\"");
  return key;
}
