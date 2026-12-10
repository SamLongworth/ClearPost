import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { keyringFromEnv, open, seal, type Keyring } from "@/lib/crypto/secretBox";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { PersistenceError } from "@/lib/jobs/errors";

/*
  Applies a bank verification an admin recorded with verify_bank_details() (migration 0027):

    1. re-seals the invoice's bank details under the supplier's own record (supplier_bank_accounts, status
       verified, with who verified, when and the note). The details are decrypted and encrypted again in
       memory only; they are never logged or stored readably;
    2. marks the supplier's other accounts superseded (the supplier has changed bank), unless the admin said
       the supplier still uses the earlier account too (keep_existing);
    3. marks the verification applied and writes invoice.bank_account_verified;
    4. queues the checks again, which then compare against the verified account, and re-checks the
       supplier's other open invoices (recheck.ts), whose results may change with the accounts on file.

  Safe to repeat: each step can run twice without harm. If it cannot finish (for example the encryption keys
  are wrong), failBankVerification() marks it failed and still queues the checks, so the invoice is flagged
  again rather than left waiting.
*/

export type BankVerifyDeps = { keyring: Keyring };

export function defaultBankVerifyDeps(): BankVerifyDeps {
  return { keyring: keyringFromEnv() };
}

/** Associated data that binds each sealed copy of bank details to its own row. */
export const invoiceBankAad = (tenantId: string, invoiceId: string) => `invoice_bank_details:${tenantId}:${invoiceId}`;
export const supplierBankAad = (tenantId: string, supplierId: string) => `supplier_bank_accounts:${tenantId}:${supplierId}`;

type Verification = {
  id: string;
  tenant_id: string;
  invoice_id: string;
  supplier_id: string;
  verified_by: string;
  keep_existing: boolean;
  note: string;
  display: string;
  bank_hash: string;
  hash_key_version: number;
  state: string;
  created_at: string;
};

const DETAILS_CHANGED = "The invoice's bank details changed after they were verified, so the verification was not applied. Verify them again.";

async function queueChecks(service: SupabaseClient, v: Pick<Verification, "id" | "tenant_id" | "invoice_id">, supplierId: string | null = null) {
  await enqueueJob(service, {
    tenantId: v.tenant_id,
    type: "invoice.check",
    payload: { invoiceId: v.invoice_id },
    idempotencyKey: `invoice.check:${v.invoice_id}:bank:${v.id}`,
  });
  // The supplier's other open invoices: their bank check may change with the accounts on file.
  if (supplierId) {
    await enqueueJob(service, {
      tenantId: v.tenant_id,
      type: "supplier.bank_recheck",
      payload: { supplierId, cause: `verification:${v.id}`, excludeInvoiceId: v.invoice_id },
      idempotencyKey: `supplier.bank_recheck:verification:${v.id}`,
    });
  }
}

export async function runBankVerify(service: SupabaseClient, verificationId: string, tenantId: string, deps: BankVerifyDeps): Promise<void> {
  const { data, error } = await service
    .from("bank_verifications")
    .select("id, tenant_id, invoice_id, supplier_id, verified_by, keep_existing, note, display, bank_hash, hash_key_version, state, created_at")
    .eq("id", verificationId)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw new PersistenceError("the bank verification", error.code, "load");
  const v = data as Verification | null;
  if (!v) return;
  if (v.state !== "pending") {
    // Already applied or failed. Make sure the checks were queued (a crash may have come in between).
    await queueChecks(service, v, v.state === "applied" ? v.supplier_id : null);
    return;
  }

  const { data: inv, error: invErr } = await service
    .from("invoice_bank_details")
    .select("bank_encrypted, key_version, bank_hash, hash_key_version")
    .eq("invoice_id", v.invoice_id)
    .eq("tenant_id", v.tenant_id)
    .maybeSingle();
  if (invErr) throw new PersistenceError("the bank details", invErr.code, "load");
  if (!inv || inv.bank_hash !== v.bank_hash || inv.hash_key_version !== v.hash_key_version) {
    return failBankVerification(service, v.id, v.tenant_id, DETAILS_CHANGED);
  }

  // Decrypt under the invoice's binding, re-encrypt under the supplier's. Plain text stays in memory only.
  const plain = open({ ciphertext: inv.bank_encrypted, keyVersion: inv.key_version }, invoiceBankAad(v.tenant_id, v.invoice_id), deps.keyring);
  const sealed = seal(plain, supplierBankAad(v.tenant_id, v.supplier_id), deps.keyring);

  const verified = { status: "verified", verified_by: v.verified_by, verified_at: v.created_at, verified_note: v.note, bank_encrypted: sealed.ciphertext, key_version: sealed.keyVersion, display: v.display };
  const { data: existing, error: exErr } = await service
    .from("supplier_bank_accounts")
    .select("id")
    .eq("tenant_id", v.tenant_id)
    .eq("supplier_id", v.supplier_id)
    .eq("bank_hash", v.bank_hash)
    .maybeSingle();
  if (exErr) throw new PersistenceError("the supplier's bank accounts", exErr.code, "load");
  let accountId: string;
  if (existing) {
    const { error: upErr } = await service.from("supplier_bank_accounts").update(verified).eq("id", existing.id);
    if (upErr) throw new PersistenceError("the supplier's bank account", upErr.code);
    accountId = existing.id;
  } else {
    const { data: created, error: insErr } = await service
      .from("supplier_bank_accounts")
      .insert({ ...verified, tenant_id: v.tenant_id, supplier_id: v.supplier_id, bank_hash: v.bank_hash, hash_key_version: v.hash_key_version, source: "invoice", first_invoice_id: v.invoice_id })
      .select("id")
      .single();
    if (insErr || !created) throw new PersistenceError("the supplier's bank account", insErr?.code);
    accountId = created.id;
  }

  // The supplier has changed bank: earlier accounts no longer count as "on file" (unless it uses both).
  let n = 0;
  if (!v.keep_existing) {
    const { data: superseded, error: supErr } = await service
      .from("supplier_bank_accounts")
      .update({ status: "superseded" })
      .eq("tenant_id", v.tenant_id)
      .eq("supplier_id", v.supplier_id)
      .neq("id", accountId)
      .neq("status", "superseded")
      .select("id");
    if (supErr) throw new PersistenceError("the supplier's earlier bank accounts", supErr.code);
    n = superseded?.length ?? 0;
  }

  const { data: applied, error: apErr } = await service
    .from("bank_verifications")
    .update({ state: "applied", applied_at: new Date().toISOString(), supplier_bank_account_id: accountId })
    .eq("id", v.id)
    .eq("state", "pending")
    .select("id");
  if (apErr) throw new PersistenceError("the bank verification", apErr.code);
  if (applied?.length) {
    await recordSystemEvent(service, {
      tenantId: v.tenant_id,
      invoiceId: v.invoice_id,
      type: "invoice.bank_account_verified",
      detail: {
        summary: `Verified bank account saved to the supplier's record: ${v.display}${v.keep_existing ? ". Earlier accounts kept" : n ? `. ${n} earlier account${n === 1 ? "" : "s"} no longer accepted` : ""}`,
        display: v.display,
        superseded: n,
        kept_existing: v.keep_existing,
      },
    });
  }
  await queueChecks(service, v, v.supplier_id);
}

/** The verification could not be applied: say so, and run the checks anyway so the invoice is not left waiting. */
export async function failBankVerification(service: SupabaseClient, verificationId: string, tenantId: string, reason = "The verified bank details could not be saved to the supplier's record. Verify them again."): Promise<void> {
  const { data, error } = await service
    .from("bank_verifications")
    .update({ state: "failed" })
    .eq("id", verificationId)
    .eq("tenant_id", tenantId)
    .eq("state", "pending")
    .select("id, tenant_id, invoice_id");
  if (error) throw new PersistenceError("the bank verification", error.code);
  const v = data?.[0] as { id: string; tenant_id: string; invoice_id: string } | undefined;
  if (!v) return;
  await recordSystemEvent(service, { tenantId: v.tenant_id, invoiceId: v.invoice_id, type: "invoice.bank_verification_failed", detail: { summary: reason } });
  await queueChecks(service, v);
}
