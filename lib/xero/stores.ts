import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import type { AccountRow, ReferenceStore, SupplierRow, SyncCursors, TaxRateRow, TrackingRow } from "./sync";
import type { SecretStore } from "./tokens";
import { applyXeroBankDetails, type BankCrypto, type ContactBank } from "./bankSync";
import { queueNotification } from "@/modules/notifications/notify";

const CHUNK = 500;

function chunks<T>(rows: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK) out.push(rows.slice(i, i + CHUNK));
  return out;
}

/** PostgREST "in" list with every value quoted. */
function inList(values: string[]): string {
  return `(${values.map((v) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")})`;
}

export const NEEDS_REAUTH_MESSAGE = "Xero authorisation expired or was revoked. An admin needs to reconnect Xero.";

export function supabaseSecretStore(service: SupabaseClient): SecretStore {
  return {
    async load(connectionId) {
      const { data, error } = await service
        .from("connection_secrets")
        .select("encrypted_tokens, key_version, version")
        .eq("connection_id", connectionId)
        .maybeSingle();
      if (error) throw new Error("Could not load connection secrets.");
      return data ? { ciphertext: data.encrypted_tokens, keyVersion: data.key_version, version: data.version } : null;
    },

    async save(connectionId, tenantId, sealed, tokens, expectedVersion) {
      const now = new Date().toISOString();
      const fields = {
        encrypted_tokens: sealed.ciphertext,
        key_version: sealed.keyVersion,
        access_token_expires_at: tokens.accessTokenExpiresAt,
        refresh_token_issued_at: now,
      };
      if (expectedVersion === null) {
        const { error } = await service
          .from("connection_secrets")
          .upsert({ connection_id: connectionId, tenant_id: tenantId, version: 0, ...fields }, { onConflict: "connection_id" });
        if (error) throw new Error("Could not store connection secrets.");
        return true;
      }
      const { data, error } = await service
        .from("connection_secrets")
        .update({ ...fields, version: expectedVersion + 1 })
        .eq("connection_id", connectionId)
        .eq("version", expectedVersion)
        .select("connection_id");
      if (error) throw new Error("Could not store connection secrets.");
      return (data ?? []).length === 1;
    },

    async markNeedsReauth(connectionId, tenantId) {
      const { data } = await service
        .from("connections")
        .update({ status: "needs_reauth", last_sync_error: NEEDS_REAUTH_MESSAGE })
        .eq("id", connectionId)
        .eq("status", "connected")
        .select("id");
      if ((data ?? []).length > 0) {
        await recordSystemEvent(service, {
          tenantId,
          type: "xero.needs_reauth",
          detail: { summary: "Xero connection needs reconnecting" },
        });
        // Tell the organisation's admins (stage D), at most once a day per connection.
        try {
          await queueNotification(service, { tenantId, kind: "xero_reconnect", key: `${connectionId}:${new Date().toISOString().slice(0, 10)}` });
        } catch {
          console.error("could not queue the Xero reconnection email");
        }
      }
    },
  };
}

export function supabaseReferenceStore(service: SupabaseClient, tenantId: string, connectionId: string, bankCrypto: BankCrypto | null = null): ReferenceStore {
  const withTenant = <T extends object>(rows: T[]) => rows.map((r) => ({ ...r, tenant_id: tenantId }));
  return {
    ...(bankCrypto ? { applyBankDetails: async (items: ContactBank[]) => void (await applyXeroBankDetails(service, tenantId, items, bankCrypto)) } : {}),
    async upsertSuppliers(rows: SupplierRow[]) {
      for (const part of chunks(rows)) {
        const { error } = await service.from("suppliers").upsert(withTenant(part), { onConflict: "tenant_id,xero_contact_id" });
        if (error) throw new Error("Could not save suppliers.");
      }
    },
    async upsertAccounts(rows: AccountRow[]) {
      for (const part of chunks(rows)) {
        const { error } = await service.from("nominal_accounts").upsert(withTenant(part), { onConflict: "tenant_id,xero_account_id" });
        if (error) throw new Error("Could not save nominal accounts.");
      }
    },
    async replaceTaxRates(rows: TaxRateRow[]) {
      if (rows.length) {
        const { error } = await service.from("tax_rates").upsert(withTenant(rows), { onConflict: "tenant_id,tax_type" });
        if (error) throw new Error("Could not save tax rates.");
      }
      let q = service.from("tax_rates").update({ status: "DELETED" }).eq("tenant_id", tenantId).neq("status", "DELETED");
      if (rows.length) q = q.not("tax_type", "in", inList(rows.map((r) => r.tax_type)));
      const { error } = await q;
      if (error) throw new Error("Could not retire old tax rates.");
    },
    async replaceTracking(rows: TrackingRow[]) {
      if (rows.length) {
        const { error } = await service.from("tracking_options").upsert(withTenant(rows), { onConflict: "tenant_id,xero_option_id" });
        if (error) throw new Error("Could not save tracking options.");
      }
      let q = service.from("tracking_options").update({ option_status: "DELETED" }).eq("tenant_id", tenantId).neq("option_status", "DELETED");
      if (rows.length) q = q.not("xero_option_id", "in", inList(rows.map((r) => r.xero_option_id)));
      const { error } = await q;
      if (error) throw new Error("Could not retire old tracking options.");
    },
    async saveCursors(cursors: SyncCursors) {
      const { error } = await service.from("connections").update({ sync_cursors: cursors }).eq("id", connectionId);
      if (error) throw new Error("Could not save sync progress.");
    },
  };
}
