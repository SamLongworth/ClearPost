import { describe, expect, it, vi } from "vitest";
import { XeroApi } from "@/lib/xero/api";
import { RateLimitError, TransientXeroError, XeroRequestError } from "@/lib/xero/errors";
import {
  CONTACTS_PAGE_SIZE,
  mapContact,
  parseXeroDate,
  syncReferenceData,
  type ReferenceStore,
  type SyncCursors,
  BANK_BASELINE_VERSION,
} from "@/lib/xero/sync";

// Mocked Xero responses, shaped like the examples in Xero's Accounting API docs.
const ACCOUNTS = {
  Accounts: [
    { AccountID: "acc-1", Code: "7300", Name: "Premises Costs", Type: "OVERHEADS", Class: "EXPENSE", Status: "ACTIVE", TaxType: "INPUT2" },
    { AccountID: "acc-2", Name: "Business Bank Account", Type: "BANK", Status: "ACTIVE", TaxType: "NONE" },
  ],
};
const contact = (i: number) => ({
  ContactID: `c-${i}`,
  ContactStatus: i % 10 === 0 ? "ARCHIVED" : "ACTIVE",
  Name: `Supplier ${i}`,
  IsSupplier: true,
  IsCustomer: false,
  PurchasesDefaultAccountCode: "5010",
  AccountsPayableTaxType: "INPUT2",
  BankAccountDetails: "12345678",
  UpdatedDateUTC: "/Date(1488391422280+0000)/",
});
const TAX_RATES = {
  TaxRates: [{ Name: "20% (VAT on Expenses)", TaxType: "INPUT2", EffectiveRate: "20.0000", Status: "ACTIVE", CanApplyToExpenses: "true" }],
};
const TRACKING = {
  TrackingCategories: [
    {
      Name: "Cost centre",
      Status: "ACTIVE",
      TrackingCategoryID: "cat-1",
      Options: [
        { TrackingOptionID: "opt-1", Name: "Facilities", Status: "ACTIVE" },
        { TrackingOptionID: "opt-2", Name: "Sales", Status: "ARCHIVED" },
      ],
    },
  ],
};

const ok = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", "x-minlimit-remaining": "55", "x-daylimit-remaining": "990", ...headers },
  });

function fakeStore() {
  const calls = { suppliers: [] as unknown[][], accounts: [] as unknown[][], taxRates: [] as unknown[][], tracking: [] as unknown[][], cursors: [] as SyncCursors[] };
  const store: ReferenceStore = {
    upsertSuppliers: async (r) => void calls.suppliers.push(r),
    upsertAccounts: async (r) => void calls.accounts.push(r),
    replaceTaxRates: async (r) => void calls.taxRates.push(r),
    replaceTracking: async (r) => void calls.tracking.push(r),
    saveCursors: async (c) => void calls.cursors.push({ ...c }),
  };
  return { store, calls };
}

/** Routes requests by path; records URL and headers. */
function xeroMock(routes: Record<string, (url: URL) => Response>) {
  const seen: { url: URL; headers: Record<string, string> }[] = [];
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    seen.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const key = url.pathname.split("/").pop()!;
    const route = routes[key];
    if (!route) throw new Error(`unexpected ${url.pathname}`);
    return route(url);
  });
  return { fetchMock, seen };
}

const api = (fetchMock: ReturnType<typeof vi.fn>, getAccessToken = vi.fn().mockResolvedValue("at")) =>
  new XeroApi({ xeroTenantId: "org-1", getAccessToken, fetch: fetchMock as never });

describe("mapping", () => {
  it("parses Xero's /Date()/ format", () => {
    expect(parseXeroDate("/Date(1488391422280+0000)/")?.toISOString()).toBe("2017-03-01T18:03:42.280Z");
    expect(parseXeroDate("2026-11-28T16:02:31")?.getUTCFullYear()).toBe(2026);
    expect(parseXeroDate(undefined)).toBeNull();
  });
  it("maps a contact and leaves bank details out", () => {
    const row = mapContact(contact(1))!;
    expect(row).toMatchObject({ xero_contact_id: "c-1", name: "Supplier 1", is_supplier: true, default_nominal: "5010", default_tax_type: "INPUT2", active: true });
    expect(JSON.stringify(row)).not.toContain("12345678");
  });
});

describe("syncReferenceData", () => {
  const t0 = new Date("2026-12-01T10:00:00Z");

  it("a connection synced before bank details were read gets one full contacts pass, then goes back to incremental", async () => {
    const routes = { Accounts: () => ok(ACCOUNTS), Contacts: () => ok({ Contacts: [] }), TaxRates: () => ok(TAX_RATES), TrackingCategories: () => ok(TRACKING) };
    const earlier = { contacts: "2026-12-01T09:00:00.000Z", contactsFull: "2026-11-30T09:00:00.000Z", accounts: "2026-12-01T09:00:00.000Z" };
    const { store } = fakeStore();
    store.applyBankDetails = async () => undefined;
    const first = xeroMock(routes);
    const r1 = await syncReferenceData(api(first.fetchMock), store, earlier, () => t0);
    expect(r1.fullContacts).toBe(true);
    expect(first.seen.find((x) => x.url.pathname.endsWith("/Contacts"))!.headers["If-Modified-Since"]).toBeUndefined();
    // An earlier baseline version (true, before missing fields counted as "no details") also gets a full pass.
    expect((await syncReferenceData(api(xeroMock(routes).fetchMock), store, { ...earlier, bankBaseline: true }, () => t0)).fullContacts).toBe(true);
    const saved = { ...earlier, contactsFull: t0.toISOString(), bankBaseline: BANK_BASELINE_VERSION };
    const second = xeroMock(routes);
    const r2 = await syncReferenceData(api(second.fetchMock), store, saved, () => new Date(t0.getTime() + 3_600_000));
    expect(r2.fullContacts).toBe(false);
    // Without bank details configured, nothing changes for incremental syncs.
    const plain = fakeStore().store;
    expect((await syncReferenceData(api(xeroMock(routes).fetchMock), plain, earlier, () => t0)).fullContacts).toBe(false);
  });

  it("hands each contact's bank details to the store, parsed strictly (never the raw text)", async () => {
    const contacts = [
      { ...contact(1), BankAccountDetails: "99-01-23 12345678" },
      { ...contact(2), BankAccountDetails: "99-01-23 123456789" },
      { ...contact(3), BankAccountDetails: "" },
      Object.fromEntries(Object.entries(contact(4)).filter(([k]) => k !== "BankAccountDetails")),
    ];
    const { fetchMock } = xeroMock({ Accounts: () => ok(ACCOUNTS), Contacts: () => ok({ Contacts: contacts }), TaxRates: () => ok(TAX_RATES), TrackingCategories: () => ok(TRACKING) });
    const { store } = fakeStore();
    const banks: { xeroContactId: string; bank: { kind: string } }[] = [];
    store.applyBankDetails = async (items) => void banks.push(...items);
    await syncReferenceData(api(fetchMock), store, {}, () => t0);
    expect(banks.map((b) => `${b.xeroContactId}:${b.bank.kind}`)).toEqual(["c-1:bank", "c-2:unreadable", "c-3:none", "c-4:none"]);
    const first = banks[0].bank as { kind: "bank"; normalised: { key: string } };
    expect(first.normalised.key).toBe("uk:990123:12345678");
  });

  it("does a first full sync with paging, then stores cursors", async () => {
    const page1 = Array.from({ length: CONTACTS_PAGE_SIZE }, (_, i) => contact(i + 1));
    const page2 = [contact(101), contact(102)];
    const { fetchMock, seen } = xeroMock({
      Accounts: () => ok(ACCOUNTS),
      Contacts: (u) => ok({ Contacts: u.searchParams.get("page") === "1" ? page1 : page2 }),
      TaxRates: () => ok(TAX_RATES),
      TrackingCategories: () => ok(TRACKING),
    });
    const { store, calls } = fakeStore();
    const result = await syncReferenceData(api(fetchMock), store, {}, () => t0);

    expect(result).toEqual({ suppliers: 102, accounts: 2, taxRates: 1, trackingOptions: 2, fullContacts: true });
    expect(seen.every((s) => s.headers["xero-tenant-id"] === "org-1")).toBe(true);
    expect(seen.find((s) => s.url.pathname.endsWith("Accounts"))!.headers["If-Modified-Since"]).toBeUndefined();
    const contactCalls = seen.filter((s) => s.url.pathname.endsWith("Contacts"));
    expect(contactCalls.map((s) => s.url.searchParams.get("page"))).toEqual(["1", "2"]);
    expect(contactCalls[0].url.searchParams.get("includeArchived")).toBe("true");
    expect(calls.accounts[0]).toHaveLength(2);
    expect(calls.tracking[0]).toHaveLength(2);
    const last = calls.cursors.at(-1)!;
    expect(last.accounts).toBe("2026-12-01T09:55:00.000Z");
    expect(last.contacts).toBe("2026-12-01T09:55:00.000Z");
    expect(last.contactsFull).toBe(t0.toISOString());
  });

  it("sends If-Modified-Since on later runs and handles 304", async () => {
    const { fetchMock, seen } = xeroMock({
      Accounts: () => new Response(null, { status: 304 }),
      Contacts: () => ok({ Contacts: [contact(7)] }),
      TaxRates: () => ok(TAX_RATES),
      TrackingCategories: () => ok(TRACKING),
    });
    const { store, calls } = fakeStore();
    const cursors = { accounts: "2026-12-01T04:00:00.000Z", contacts: "2026-12-01T04:00:00.000Z", contactsFull: "2026-11-30T04:00:00.000Z" };
    const result = await syncReferenceData(api(fetchMock), store, cursors, () => t0);

    expect(seen[0].headers["If-Modified-Since"]).toBe("2026-12-01T04:00:00");
    expect(seen[1].headers["If-Modified-Since"]).toBe("2026-12-01T04:00:00");
    expect(result.accounts).toBe(0);
    expect(calls.accounts).toHaveLength(0);
    expect(result.suppliers).toBe(1);
    expect(result.fullContacts).toBe(false);
  });

  it("does a full contacts pass when the last one is over a week old", async () => {
    const { fetchMock, seen } = xeroMock({
      Accounts: () => ok({ Accounts: [] }),
      Contacts: () => ok({ Contacts: [] }),
      TaxRates: () => ok(TAX_RATES),
      TrackingCategories: () => ok(TRACKING),
    });
    const cursors = { accounts: "2026-12-01T04:00:00.000Z", contacts: "2026-12-01T04:00:00.000Z", contactsFull: "2026-11-20T00:00:00.000Z" };
    const result = await syncReferenceData(api(fetchMock), fakeStore().store, cursors, () => t0);
    expect(result.fullContacts).toBe(true);
    expect(seen.find((s) => s.url.pathname.endsWith("Contacts"))!.headers["If-Modified-Since"]).toBeUndefined();
  });

  it("stops on 429 with Retry-After, keeping the progress already made", async () => {
    const { fetchMock } = xeroMock({
      Accounts: () => ok(ACCOUNTS),
      Contacts: () => new Response("rate limited body", { status: 429, headers: { "retry-after": "37", "x-rate-limit-problem": "minute" } }),
    });
    const { store, calls } = fakeStore();
    const err = await syncReferenceData(api(fetchMock), store, {}, () => t0).catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfterSeconds).toBe(37);
    expect(err.problem).toBe("minute");
    expect(calls.cursors).toHaveLength(1); // accounts step was saved
    expect(calls.cursors[0].accounts).toBeDefined();
    expect(calls.cursors[0].contacts).toBeUndefined();
  });
});

describe("XeroApi", () => {
  it("refreshes once and retries on 401", async () => {
    const getAccessToken = vi.fn().mockResolvedValueOnce("stale").mockResolvedValueOnce("renewed");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(ok({ TaxRates: [] }));
    await api(fetchMock, getAccessToken).get("TaxRates");
    expect(getAccessToken.mock.calls).toEqual([[false], [true]]);
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer renewed");
  });

  it("pauses itself before the minute allowance runs out", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ TaxRates: [] }, { "x-minlimit-remaining": "3" }));
    const client = api(fetchMock);
    await client.get("TaxRates");
    await expect(client.get("TaxRates")).rejects.toBeInstanceOf(RateLimitError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("classifies errors without leaking bodies", async () => {
    const e500 = (await api(vi.fn().mockResolvedValue(new Response("SECRET-BODY", { status: 500 }))).get("Accounts").catch((e: Error) => e)) as Error;
    expect(e500).toBeInstanceOf(TransientXeroError);
    expect(e500.message).not.toContain("SECRET");
    const e403 = (await api(vi.fn().mockResolvedValue(new Response("SECRET-BODY", { status: 403 }))).get("Accounts").catch((e: Error) => e)) as Error;
    expect(e403).toBeInstanceOf(XeroRequestError);
    expect(e403.message).not.toContain("SECRET");
    const timeout = await api(vi.fn().mockRejectedValue(new DOMException("timed out", "TimeoutError"))).get("Accounts").catch((e) => e);
    expect(timeout).toBeInstanceOf(TransientXeroError);
  });
});
