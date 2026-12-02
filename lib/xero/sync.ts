import type { XeroApi } from "./api";
import { parseXeroBankDetails } from "./bankDetails";
import type { ContactBank } from "./bankSync";

/*
  Incremental sync of reference data from Xero.

  - Accounts and Contacts support If-Modified-Since, so after the first run only changes
    are fetched. The cursor is the time the step started, minus an overlap for clock skew;
    upserts are idempotent so the overlap is harmless.
  - Xero says changes to IsSupplier/IsCustomer do not trigger If-Modified-Since, so contacts
    get a full pass every FULL_CONTACT_RESYNC_DAYS.
  - TaxRates and TrackingCategories do not document If-Modified-Since and are small: fetched in full.
  - Cursors are saved after each step, so a rate-limited run resumes where it stopped.
*/

export const CURSOR_OVERLAP_MS = 5 * 60 * 1000;
export const FULL_CONTACT_RESYNC_DAYS = 7;
export const CONTACTS_PAGE_SIZE = 100;

/**
 * bankBaseline: the version of the bank-details reading that a full contacts pass has run with, so every
 * supplier has a baseline. Raising BANK_BASELINE_VERSION forces one more full pass.
 */
export type SyncCursors = { accounts?: string; contacts?: string; contactsFull?: string; bankBaseline?: boolean | number };
/**
 * 2: a missing BankAccountDetails field counts as "no details" (2026-12-02).
 * 3: a hyphenated sort code followed directly by the account number is read (2026-12-02).
 * Raise it whenever the reading rules change, so every contact is read again once.
 */
export const BANK_BASELINE_VERSION = 3;

export type SupplierRow = {
  xero_contact_id: string;
  name: string;
  is_supplier: boolean;
  is_customer: boolean;
  default_nominal: string | null;
  default_tax_type: string | null;
  active: boolean;
  xero_updated_at: string | null;
};
export type AccountRow = {
  xero_account_id: string;
  code: string | null;
  name: string;
  type: string | null;
  class: string | null;
  status: string;
  tax_type: string | null;
};
export type TaxRateRow = {
  tax_type: string;
  name: string;
  effective_rate: number | null;
  status: string;
  can_apply_to_expenses: boolean | null;
};
export type TrackingRow = {
  xero_category_id: string;
  category_name: string;
  category_status: string;
  xero_option_id: string;
  option_name: string;
  option_status: string;
};

/** Persistence for synced reference data (service role). Faked in unit tests. */
export interface ReferenceStore {
  upsertSuppliers(rows: SupplierRow[]): Promise<void>;
  /** Contacts' bank details, parsed strictly (bankDetails.ts). Optional: skipped when not configured. */
  applyBankDetails?(items: ContactBank[]): Promise<void>;
  upsertAccounts(rows: AccountRow[]): Promise<void>;
  /** Upserts the given rows and marks any others for the tenant as DELETED. */
  replaceTaxRates(rows: TaxRateRow[]): Promise<void>;
  replaceTracking(rows: TrackingRow[]): Promise<void>;
  saveCursors(cursors: SyncCursors): Promise<void>;
}

export type SyncResult = { suppliers: number; accounts: number; taxRates: number; trackingOptions: number; fullContacts: boolean };

type Json = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : null);

/** Xero JSON dates look like "/Date(1488391422280+0000)/". ISO strings are accepted too. */
export function parseXeroDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const ms = /\/Date\((-?\d+)([+-]\d{4})?\)\//.exec(value);
  if (ms) return new Date(Number(ms[1]));
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function mapContact(c: Json): SupplierRow | null {
  const id = str(c.ContactID);
  const name = str(c.Name);
  if (!id || !name) return null;
  return {
    xero_contact_id: id,
    name,
    is_supplier: bool(c.IsSupplier) ?? false,
    is_customer: bool(c.IsCustomer) ?? false,
    default_nominal: str(c.PurchasesDefaultAccountCode),
    default_tax_type: str(c.AccountsPayableTaxType),
    active: str(c.ContactStatus) !== "ARCHIVED",
    xero_updated_at: parseXeroDate(c.UpdatedDateUTC)?.toISOString() ?? null,
    // BankAccountDetails is never mapped here: it is parsed by bankDetails.ts and stored encrypted (bankSync.ts).
  };
}

export function mapAccount(a: Json): AccountRow | null {
  const id = str(a.AccountID);
  const name = str(a.Name);
  if (!id || !name) return null;
  return {
    xero_account_id: id,
    code: str(a.Code),
    name,
    type: str(a.Type),
    class: str(a.Class),
    status: str(a.Status) ?? "ACTIVE",
    tax_type: str(a.TaxType),
  };
}

export function mapTaxRate(t: Json): TaxRateRow | null {
  const taxType = str(t.TaxType);
  const name = str(t.Name);
  if (!taxType || !name) return null;
  const rate = Number(t.EffectiveRate);
  return {
    tax_type: taxType,
    name,
    effective_rate: Number.isFinite(rate) ? rate : null,
    status: str(t.Status) ?? "ACTIVE",
    can_apply_to_expenses: bool(t.CanApplyToExpenses),
  };
}

export function mapTracking(cat: Json): TrackingRow[] {
  const catId = str(cat.TrackingCategoryID);
  const catName = str(cat.Name);
  if (!catId || !catName) return [];
  const options = Array.isArray(cat.Options) ? (cat.Options as Json[]) : [];
  return options.flatMap((o) => {
    const optId = str(o.TrackingOptionID);
    const optName = str(o.Name);
    if (!optId || !optName) return [];
    return [
      {
        xero_category_id: catId,
        category_name: catName,
        category_status: str(cat.Status) ?? "ACTIVE",
        xero_option_id: optId,
        option_name: optName,
        option_status: str(o.Status) ?? "ACTIVE",
      },
    ];
  });
}

function cursorFrom(startedAt: Date): string {
  return new Date(startedAt.getTime() - CURSOR_OVERLAP_MS).toISOString();
}

export async function syncReferenceData(
  api: XeroApi,
  store: ReferenceStore,
  initial: SyncCursors,
  now: () => Date = () => new Date(),
): Promise<SyncResult> {
  const cursors: SyncCursors = { ...initial };
  const result: SyncResult = { suppliers: 0, accounts: 0, taxRates: 0, trackingOptions: 0, fullContacts: false };

  // 1. Accounts (nominal codes)
  {
    const started = now();
    const since = cursors.accounts ? new Date(cursors.accounts) : null;
    const body = await api.get<{ Accounts?: Json[] }>("Accounts", { modifiedSince: since });
    const rows = (body?.Accounts ?? []).map(mapAccount).filter((r): r is AccountRow => r !== null);
    if (rows.length) await store.upsertAccounts(rows);
    result.accounts = rows.length;
    cursors.accounts = cursorFrom(started);
    await store.saveCursors(cursors);
  }

  // 2. Contacts, paged. Full pass when the last one is older than FULL_CONTACT_RESYNC_DAYS.
  {
    const started = now();
    const lastFull = cursors.contactsFull ? new Date(cursors.contactsFull).getTime() : 0;
    // A connection synced before bank details were read needs one full pass, or unchanged contacts would never
    // be read and their bank details never baselined.
    const needsBankBaseline = !!store.applyBankDetails && cursors.bankBaseline !== BANK_BASELINE_VERSION;
    const full = !cursors.contacts || started.getTime() - lastFull > FULL_CONTACT_RESYNC_DAYS * 86_400_000 || needsBankBaseline;
    const since = full ? null : new Date(cursors.contacts!);
    result.fullContacts = full;
    for (let page = 1; ; page++) {
      const body = await api.get<{ Contacts?: Json[] }>("Contacts", {
        query: { page, pageSize: CONTACTS_PAGE_SIZE, includeArchived: true },
        modifiedSince: since,
      });
      const raw = body?.Contacts ?? [];
      const rows = raw.map(mapContact).filter((r): r is SupplierRow => r !== null);
      if (rows.length) await store.upsertSuppliers(rows);
      if (rows.length && store.applyBankDetails) {
        const banks = raw.flatMap((c): ContactBank[] => (str(c.ContactID) ? [{ xeroContactId: str(c.ContactID) as string, bank: parseXeroBankDetails(c.BankAccountDetails) }] : []));
        await store.applyBankDetails(banks);
      }
      result.suppliers += rows.length;
      if (raw.length < CONTACTS_PAGE_SIZE) break;
    }
    cursors.contacts = cursorFrom(started);
    if (full) cursors.contactsFull = started.toISOString();
    if (full && store.applyBankDetails) cursors.bankBaseline = BANK_BASELINE_VERSION;
    await store.saveCursors(cursors);
  }

  // 3. Tax rates (full)
  {
    const body = await api.get<{ TaxRates?: Json[] }>("TaxRates");
    const rows = (body?.TaxRates ?? []).map(mapTaxRate).filter((r): r is TaxRateRow => r !== null);
    await store.replaceTaxRates(rows);
    result.taxRates = rows.length;
  }

  // 4. Tracking categories and options (full, including archived so history still resolves)
  {
    const body = await api.get<{ TrackingCategories?: Json[] }>("TrackingCategories", { query: { includeArchived: true } });
    const rows = (body?.TrackingCategories ?? []).flatMap(mapTracking);
    await store.replaceTracking(rows);
    result.trackingOptions = rows.length;
  }

  return result;
}
