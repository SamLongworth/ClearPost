// Review Tier 1, finding 7: an earlier copy keyed on its printed name still meets a later copy keyed on its
// matched supplier, and the other way round.
import { describe, expect, it } from "vitest";
import { findDuplicate, normNumber, sameSupplier, type LedgerInvoice } from "@/lib/checks/engine";
import { altKeysFor, supplierKeyFor } from "@/lib/checks/assess";

const earlier = (over: Partial<LedgerInvoice>): LedgerInvoice => ({ id: "e1", supplierKey: "raw:kestrel tools", invoiceNumber: "KT-1", gross: 120, invoiceDate: "2026-11-20", docType: "invoice", ...over });
const matched = { supplier: { id: "s1" } } as unknown as Parameters<typeof supplierKeyFor>[0];
const unmatched = { supplier: null } as unknown as Parameters<typeof supplierKeyFor>[0];

describe("same supplier across matching", () => {
  it("unmatched earlier, matched now: caught by the printed name", () => {
    const now = { supplierKey: supplierKeyFor(matched, "Kestrel Tools"), altKeys: altKeysFor(matched, "Kestrel Tools"), invoiceNumber: "KT 1", gross: 99, invoiceDate: "2026-12-01", docType: "invoice" };
    expect(now.supplierKey).toBe("sup:s1");
    expect(findDuplicate(now, [earlier({})])).toEqual({ id: "e1", how: "number" });
  });
  it("matched earlier, unmatched now: caught by the earlier one's printed name", () => {
    const now = { supplierKey: supplierKeyFor(unmatched, "Kestrel Tools"), altKeys: altKeysFor(unmatched, "Kestrel Tools"), invoiceNumber: "KT-1", gross: 99, invoiceDate: "2026-12-01", docType: "invoice" };
    expect(findDuplicate(now, [earlier({ supplierKey: "sup:s1", altKeys: ["raw:kestrel tools"] })])).toEqual({ id: "e1", how: "number" });
  });
  it("different suppliers with the same number are not duplicates", () => {
    expect(sameSupplier({ supplierKey: "sup:s1", altKeys: ["raw:kestrel tools"] }, { supplierKey: "sup:s2", altKeys: ["raw:harrow"] })).toBe(false);
  });
  it("an empty printed name never links two suppliers", () => {
    expect(altKeysFor(matched, "")).toEqual([]);
    expect(sameSupplier({ supplierKey: "sup:s1", altKeys: ["raw:"] }, { supplierKey: "sup:s2", altKeys: ["raw:"] })).toBe(false);
  });
  it("the invoice number is compared in the form the database indexes", () => expect(normNumber("inv/2026-001 a")).toBe("INV2026001A"));
});
