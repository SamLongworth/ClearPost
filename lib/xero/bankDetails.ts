// Reading a Xero contact's BankAccountDetails (one free-text field) strictly. Only two forms count:
//   - a UK sort code (NN-NN-NN, NN NN NN or NNNNNN), a space or hyphen, then a 6 to 8 digit account number,
//     with nothing else in the field; or a hyphenated sort code followed directly by the account number
//     (NN-NN-NNAAAAAAAA), which is how Xero stores "NN-NN-NN AAAAAAAA" typed into a contact (it drops the space;
//     seen in the Demo Company on 2026-12-02). The hyphens fix where the sort code ends, so this is unambiguous.
//     A bare run of digits is not accepted: nothing shows where the sort code ends;
//   - an IBAN with a valid mod-97 checksum (spaces allowed between groups).
// An empty or missing field is "no details" (Xero leaves out fields that were never set: seen in the Demo
// Company on 2026-12-02). Anything else is "unreadable" and never matches anything (fail safe).
// Pure; never logs. The raw text is used only to build the normalised details and is not kept.
import { normaliseBank, type BankInput, type NormalisedBank } from "@/lib/crypto/bank";

export type XeroBank =
  | { kind: "none" }
  | { kind: "unreadable" }
  | { kind: "bank"; input: BankInput; normalised: NormalisedBank };

const UK = /^(\d{2}-\d{2}-\d{2}|\d{2} \d{2} \d{2}|\d{6})[ -]+(\d{6,8})$/;
const UK_JOINED = /^(\d{2}-\d{2}-\d{2})(\d{6,8})$/;

/** ISO 13616 mod-97 check: move the first four characters to the end, letters to numbers, remainder 1. */
export function ibanChecksumValid(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

export function parseXeroBankDetails(value: unknown): XeroBank {
  if (value === undefined || value === null) return { kind: "none" };
  if (typeof value !== "string") return { kind: "unreadable" };
  const text = value.trim();
  if (text === "") return { kind: "none" };

  const uk = UK.exec(text) ?? UK_JOINED.exec(text);
  if (uk) {
    const input: BankInput = { sort_code: uk[1].replace(/\D/g, ""), account_number: uk[2], iban: null };
    const normalised = normaliseBank(input);
    return normalised && normalised.key.startsWith("uk:") ? { kind: "bank", input, normalised } : { kind: "unreadable" };
  }

  // An IBAN: letters, digits and single spaces only, nothing else.
  if (/^[A-Za-z]{2}\d{2}( ?[A-Za-z0-9]){11,30}$/.test(text)) {
    const iban = text.replace(/ /g, "").toUpperCase();
    if (ibanChecksumValid(iban)) {
      const input: BankInput = { sort_code: null, account_number: null, iban };
      const normalised = normaliseBank(input);
      if (normalised && normalised.key.startsWith("iban:")) return { kind: "bank", input, normalised };
    }
  }
  return { kind: "unreadable" };
}
