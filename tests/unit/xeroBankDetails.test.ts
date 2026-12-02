// The strict reading of Xero's BankAccountDetails. Synthetic values only.
import { describe, expect, it } from "vitest";
import { normaliseBank } from "@/lib/crypto/bank";
import { ibanChecksumValid, parseXeroBankDetails } from "@/lib/xero/bankDetails";

// A synthetic IBAN with a correct checksum (built from the "GB" + "WEST" + sort code + account pattern).
function makeIban(country: string, bban: string): string {
  const digits = (bban + country + "00").replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rem = 0;
  for (const d of digits) rem = (rem * 10 + Number(d)) % 97;
  return `${country}${String(98 - rem).padStart(2, "0")}${bban}`;
}
const IBAN = makeIban("GB", "WEST99012312345678");

describe("parseXeroBankDetails: what counts as bank details", () => {
  it.each([
    ["99-01-23 12345678"],
    ["99 01 23 12345678"],
    ["990123 12345678"],
    ["99-01-23-12345678"],
    ["  99-01-23   12345678  "],
  ])("a UK sort code and an 8-digit account: %s", (text) => {
    const r = parseXeroBankDetails(text);
    expect(r.kind).toBe("bank");
    if (r.kind === "bank") {
      expect(r.normalised.key).toBe("uk:990123:12345678");
      expect(r.normalised.display).toBe("Sort code 99-01-23, account ending 5678");
    }
  });

  it("as Xero stores it: a hyphenated sort code followed directly by the account (Xero drops the space)", () => {
    for (const [text, key] of [["99-01-2312345678", "uk:990123:12345678"], ["99-01-232345678", "uk:990123:02345678"], ["99-01-23345678", "uk:990123:00345678"]]) {
      const r = parseXeroBankDetails(text);
      expect(r.kind, text).toBe("bank");
      if (r.kind === "bank") expect(r.normalised.key).toBe(key);
    }
  });

  it("6 and 7 digit accounts are read with their leading zeros, exactly as the invoice side reads them", () => {
    const six = parseXeroBankDetails("99-01-23 345678");
    const seven = parseXeroBankDetails("99-01-23 2345678");
    expect(six.kind === "bank" && six.normalised.key).toBe("uk:990123:00345678");
    expect(seven.kind === "bank" && seven.normalised.key).toBe("uk:990123:02345678");
    // The same details printed on an invoice give the same key, so they can match.
    expect(normaliseBank({ sort_code: "99-01-23", account_number: "345678", iban: null })!.key).toBe("uk:990123:00345678");
  });

  it("an IBAN with a valid checksum, with or without spaces, in either case", () => {
    expect(ibanChecksumValid(IBAN)).toBe(true);
    for (const text of [IBAN, IBAN.replace(/(.{4})/g, "$1 ").trim(), IBAN.toLowerCase()]) {
      const r = parseXeroBankDetails(text);
      expect(r.kind, text).toBe("bank");
      if (r.kind === "bank") expect(r.normalised.key).toBe(`iban:${IBAN}`);
    }
  });
});

describe("parseXeroBankDetails: fail safe", () => {
  it.each([
    ["99-01-23 123456789", "a 9-digit account (the Demo Company's format)"],
    ["99-01-23 12345", "a 5-digit account"],
    ["99-01-2 12345678", "a short sort code"],
    ["9901231234567", "sort code and account run together, no hyphens"],
    ["99012312345678", "14 digits with no hyphens"],
    ["99 01 2312345678", "a spaced sort code run into the account"],
    ["99-01-23123456789", "a hyphenated sort code run into 9 digits"],
    ["99-01-2312345", "a hyphenated sort code run into 5 digits"],
    ["12345678", "an account number without a sort code"],
    ["Sort code 99-01-23 account 12345678", "words around the numbers"],
    ["99-01-23 12345678 / 99-01-24 87654321", "two accounts in one field"],
    ["99-01-23 12345678 (old)", "a note after the account"],
    ["99.01.23 12345678", "dots as separators"],
    ["99-01 23 12345678", "mixed sort code separators"],
    [IBAN.slice(0, -1) + (IBAN.endsWith("1") ? "2" : "1"), "an IBAN with a wrong checksum"],
    [`${IBAN}X`, "an IBAN with a character added"],
    ["GB00 WEST 9901 2312 3456 78", "an IBAN with check digits 00"],
    ["see supplier portal", "free text"],
  ])("%s -> unreadable (%s)", (text) => {
    expect(parseXeroBankDetails(text)).toEqual({ kind: "unreadable" });
  });

  it("empty or missing means no details (Xero leaves out fields that were never set)", () => {
    expect(parseXeroBankDetails("")).toEqual({ kind: "none" });
    expect(parseXeroBankDetails("   ")).toEqual({ kind: "none" });
    expect(parseXeroBankDetails(null)).toEqual({ kind: "none" });
    expect(parseXeroBankDetails(undefined)).toEqual({ kind: "none" });
    expect(parseXeroBankDetails(12345678)).toEqual({ kind: "unreadable" });
  });
});
