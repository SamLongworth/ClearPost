// Which accounts count as on file (admin-verified above Xero-sourced), and what the bank check then says.
// Synthetic hashes only.
import { describe, expect, it } from "vitest";
import { accountsOnFile, XERO_CHANGE_WARN_DAYS, type StoredAccount } from "../../lib/checks/bankRanking";
import { runChecks, type BankFacts, type CheckFacts } from "../../lib/checks/engine";

const NOW = new Date("2026-12-02T12:00:00Z");
const acc = (over: Partial<StoredAccount>): StoredAccount => ({ supplierId: "s1", hash: "h", hashKeyVersion: 1, status: "unverified", source: "xero", xeroChangedAt: null, acknowledgedAt: null, ...over });

function bank(b: Partial<BankFacts>) {
  const f: CheckFacts = {
    today: "2026-12-02", docType: "invoice", currency: "GBP", invoiceDate: "2026-11-20", net: 100, vat: 20, gross: 120,
    lines: [{ net: 100, vatRate: 20, vat: 20 }], finalProblems: [], duplicate: null,
    match: { method: "exact", supplierName: "Brightwell Packaging Ltd", defaultTaxType: "INPUT2" },
    bank: { printedBefore: false, printed: true, invoiceHash: "h-invoice", readProblem: false, onFile: [], ...b },
  };
  return runChecks(f).find((c) => c.check === "bank")!;
}

describe("accountsOnFile: ranking", () => {
  it("with no admin-verified account, Xero's current account counts", () => {
    expect(accountsOnFile([acc({ hash: "h-xero" })], "s1", 1, NOW).hashes).toEqual(["h-xero"]);
  });

  it("an admin-verified account ranks above Xero's: only verified accounts count", () => {
    const rows = [acc({ hash: "h-xero" }), acc({ hash: "h-verified", status: "verified", source: "invoice" })];
    expect(accountsOnFile(rows, "s1", 1, NOW).hashes).toEqual(["h-verified"]);
  });

  it("a Xero account that an admin verified counts as verified", () => {
    const rows = [acc({ hash: "h-both", status: "verified" }), acc({ hash: "h-other", source: "invoice" })];
    expect(accountsOnFile(rows, "s1", 1, NOW).hashes).toEqual(["h-both"]);
  });

  it("superseded accounts, other suppliers' accounts and other hash key versions never count", () => {
    const rows = [acc({ hash: "h-old", status: "superseded" }), acc({ hash: "h-s2", supplierId: "s2" }), acc({ hash: "h-v2", hashKeyVersion: 2 })];
    expect(accountsOnFile(rows, "s1", 1, NOW).hashes).toEqual([]);
  });

  it(`a change in Xero warns for ${XERO_CHANGE_WARN_DAYS} days unless acknowledged`, () => {
    const changed = (hoursAgo: number, ack: string | null = null) =>
      accountsOnFile([acc({ hash: "h-new", xeroChangedAt: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(), acknowledgedAt: ack })], "s1", 1, NOW).recentChanges;
    expect(changed(1)).toEqual([{ hash: "h-new", changedOn: "2026-12-02", warnUntil: "2026-12-09" }]);
    expect(changed(6 * 24 + 23)).toHaveLength(1);
    expect(changed(7 * 24)).toEqual([]); // 7 days on
    expect(changed(1, NOW.toISOString())).toEqual([]); // acknowledged
  });

  it("a recent Xero change does not matter when a verified account outranks it", () => {
    const rows = [acc({ hash: "h-new", xeroChangedAt: NOW.toISOString() }), acc({ hash: "h-verified", status: "verified", source: "invoice" })];
    expect(accountsOnFile(rows, "s1", 1, NOW)).toEqual({ hashes: ["h-verified"], recentChanges: [] });
  });
});

describe("the bank check with Xero-sourced details", () => {
  it("a match with Xero's details passes", () => {
    expect(bank({ onFile: ["h-invoice"] })).toMatchObject({ result: "pass", label: "Bank details match" });
  });

  it("a mismatch with Xero's details flags", () => {
    expect(bank({ onFile: ["h-xero"] })).toMatchObject({ result: "fail", label: "Bank details differ" });
  });

  it("matching Xero's details while a verified account outranks them flags (the ranked list holds only the verified one)", () => {
    const onFile = accountsOnFile([acc({ hash: "h-invoice" }), acc({ hash: "h-verified", status: "verified", source: "invoice" })], "s1", 1, NOW).hashes;
    expect(bank({ onFile })).toMatchObject({ result: "fail" });
  });

  it("Xero has no details: today's behaviour (new bank details)", () => {
    expect(bank({ onFile: [] })).toMatchObject({ result: "warn", label: "New bank details" });
  });

  it("Xero holds details Clearpost can't read: says so instead of the generic warning, and never passes", () => {
    const r = bank({ onFile: [], xeroUnreadable: true });
    expect(r).toMatchObject({ result: "warn", label: "Xero bank details unreadable" });
    expect(r.reason).toMatch(/^Xero holds bank details that Clearpost can't read/);
  });

  it("unreadable in Xero but an admin-verified account on file: compared normally", () => {
    expect(bank({ onFile: ["h-invoice"], xeroUnreadable: true })).toMatchObject({ result: "pass" });
    expect(bank({ onFile: ["h-other"], xeroUnreadable: true })).toMatchObject({ result: "fail" });
  });

  it("matching details that changed in Xero recently warns with the dates, instead of passing", () => {
    const r = bank({ onFile: ["h-invoice"], recentXeroChanges: [{ hash: "h-invoice", changedOn: "2026-12-02", warnUntil: "2026-12-09" }] });
    expect(r).toMatchObject({ result: "warn", label: "Bank details changed in Xero" });
    expect(r.reason).toMatch(/changed there on 2026-12-02.*after 2026-12-09/);
  });

  it("a recent change to other details does not affect a match", () => {
    expect(bank({ onFile: ["h-invoice", "h-new"], recentXeroChanges: [{ hash: "h-new", changedOn: "2026-12-02", warnUntil: "2026-12-09" }] })).toMatchObject({ result: "pass" });
  });
});
