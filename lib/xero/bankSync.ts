import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { BANK_HASH_KEY_VERSION, hashBank } from "@/lib/crypto/bank";
import { seal, type Keyring } from "@/lib/crypto/secretBox";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { PersistenceError } from "@/lib/jobs/errors";
import type { XeroBank } from "./bankDetails";
import { queueNotification } from "@/modules/notifications/notify";

/*
  Applies the bank details Xero holds for each synced contact (parsed strictly by bankDetails.ts) to the
  supplier's stored accounts (docs/week3-plan.md, stage 3b; docs/compliance.md).

  - Stored exactly like any other account: sealed under the supplier's record, keyed hash, masked display,
    source "xero". Xero's raw text is never stored or logged, including when it cannot be read.
  - An admin-verified account is never overwritten or superseded here.
  - The first time a supplier is synced is a baseline. After that, any change (added, changed, removed, now
    unreadable) writes xero.bank_details_changed, and new Xero-sourced details carry xero_changed_at so
    invoices matching them warn until an admin acknowledges the change (or for 7 days).
  - Whenever what Xero holds for a supplier changes (baseline included), its open invoices are checked again.
*/

export type BankCrypto = { keyring: Keyring; hashKey: Buffer };
export type ContactBank = { xeroContactId: string; bank: XeroBank };

type Supplier = { id: string; name: string; xero_bank_seen_at: string | null; xero_bank_unreadable: boolean };
type Account = { id: string; supplier_id: string; bank_hash: string; status: string; source: string };
type State = { kind: "none" } | { kind: "unreadable" } | { kind: "bank"; hash: string };

const supplierAad = (tenantId: string, supplierId: string) => `supplier_bank_accounts:${tenantId}:${supplierId}`;

function describe(prev: State, next: State, display: string | null): string {
  if (next.kind === "bank") return prev.kind === "none" ? `added (${display})` : `changed to ${display}`;
  if (next.kind === "unreadable") return "changed to something Clearpost can't read";
  return "removed";
}

export async function applyXeroBankDetails(
  service: SupabaseClient,
  tenantId: string,
  items: ContactBank[],
  crypto: BankCrypto,
  now: Date = new Date(),
): Promise<{ changed: number }> {
  const wanted = items;
  let changed = 0;
  for (let i = 0; i < wanted.length; i += 200) {
    const part = wanted.slice(i, i + 200);
    const { data: sups, error } = await service
      .from("suppliers")
      .select("id, name, xero_contact_id, xero_bank_seen_at, xero_bank_unreadable")
      .eq("tenant_id", tenantId)
      .in("xero_contact_id", part.map((p) => p.xeroContactId));
    if (error) throw new PersistenceError("suppliers", error.code, "load");
    const byContact = new Map((sups ?? []).map((s) => [s.xero_contact_id as string, s as Supplier]));
    const ids = (sups ?? []).map((s) => s.id as string);
    const { data: accs, error: accErr } = ids.length
      ? await service.from("supplier_bank_accounts").select("id, supplier_id, bank_hash, status, source").eq("tenant_id", tenantId).in("supplier_id", ids)
      : { data: [], error: null };
    if (accErr) throw new PersistenceError("supplier bank accounts", accErr.code, "load");
    const accounts = (accs ?? []) as Account[];

    for (const item of part) {
      const sup = byContact.get(item.xeroContactId);
      if (!sup) continue;
      if (await applyOne(service, tenantId, sup, accounts.filter((a) => a.supplier_id === sup.id), item.bank, crypto, now)) changed++;
    }
  }
  return { changed };
}

async function applyOne(service: SupabaseClient, tenantId: string, sup: Supplier, accounts: Account[], bank: XeroBank, crypto: BankCrypto, now: Date): Promise<boolean> {
  const at = now.toISOString();
  const activeXero = accounts.filter((a) => a.source === "xero" && a.status === "unverified");
  const prev: State = sup.xero_bank_unreadable ? { kind: "unreadable" } : activeXero.length ? { kind: "bank", hash: activeXero[0].bank_hash } : { kind: "none" };
  const next: State =
    bank.kind === "bank" ? { kind: "bank", hash: hashBank(bank.normalised.key, crypto.hashKey) } : bank.kind === "unreadable" ? { kind: "unreadable" } : { kind: "none" };
  const seen = sup.xero_bank_seen_at !== null;
  const same = prev.kind === next.kind && (prev.kind !== "bank" || prev.hash === (next as { hash: string }).hash);

  if (same) {
    if (!seen) {
      const { error } = await service.from("suppliers").update({ xero_bank_seen_at: at }).eq("id", sup.id);
      if (error) throw new PersistenceError("the supplier", error.code);
    }
    return false;
  }

  // What Xero held before no longer counts (admin-verified accounts are never touched).
  const stale = activeXero.filter((a) => next.kind !== "bank" || a.bank_hash !== next.hash).map((a) => a.id);
  if (stale.length) {
    const { error } = await service.from("supplier_bank_accounts").update({ status: "superseded" }).in("id", stale);
    if (error) throw new PersistenceError("supplier bank accounts", error.code);
  }

  let display: string | null = null;
  if (next.kind === "bank" && bank.kind === "bank") {
    display = bank.normalised.display;
    const existing = accounts.find((a) => a.bank_hash === next.hash);
    if (!existing || existing.status !== "verified") {
      const sealed = seal(JSON.stringify(bank.input), supplierAad(tenantId, sup.id), crypto.keyring);
      const fields = {
        source: "xero",
        status: "unverified",
        bank_encrypted: sealed.ciphertext,
        key_version: sealed.keyVersion,
        hash_key_version: BANK_HASH_KEY_VERSION,
        display,
        // Only a change after the baseline warns.
        xero_changed_at: seen ? at : null,
        change_acknowledged_at: null,
        change_acknowledged_by: null,
      };
      const res = existing
        ? await service.from("supplier_bank_accounts").update(fields).eq("id", existing.id)
        : await service.from("supplier_bank_accounts").insert({ ...fields, tenant_id: tenantId, supplier_id: sup.id, bank_hash: next.hash });
      if (res.error) throw new PersistenceError("the supplier's bank account", res.error.code);
    }
  }

  const { error: supErr } = await service.from("suppliers").update({ xero_bank_seen_at: at, xero_bank_unreadable: next.kind === "unreadable" }).eq("id", sup.id);
  if (supErr) throw new PersistenceError("the supplier", supErr.code);

  if (seen) {
    await recordSystemEvent(service, {
      tenantId,
      type: "xero.bank_details_changed",
      detail: {
        summary: `Bank details for ${sup.name} in Xero ${describe(prev, next, display)}`,
        supplier_id: sup.id,
        change: next.kind === "bank" ? (prev.kind === "none" ? "added" : "changed") : next.kind === "unreadable" ? "unreadable" : "removed",
        display,
      },
    });
    // Tell the organisation's admins (stage D): the supplier's name only, never the bank details.
    try {
      await queueNotification(service, { tenantId, kind: "xero_bank_change", key: `${sup.id}:${now.getTime()}`, payload: { supplierId: sup.id } });
    } catch {
      console.error("could not queue the bank change email");
    }
  }
  await enqueueJob(service, {
    tenantId,
    type: "supplier.bank_recheck",
    payload: { supplierId: sup.id, cause: `xero-sync:${now.getTime()}` },
    idempotencyKey: `supplier.bank_recheck:xero-sync:${sup.id}:${now.getTime()}`,
  });
  return true;
}
