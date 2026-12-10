import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { tenantHasModule } from "@/lib/tenancy/tenantHasModule";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { PersistenceError } from "@/lib/jobs/errors";
import { INVOICE_BUCKET, invoicePath } from "@/lib/storage/invoices";
import { inboundDomain } from "./address";
import { DEFAULT_INBOUND_LIMITS, type InboundDeps, type InboundLimits } from "./handler";

function positiveInt(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function inboundLimitsFromEnv(env: Record<string, string | undefined> = process.env): InboundLimits {
  return { ...DEFAULT_INBOUND_LIMITS, perAddressPerHour: positiveInt(env.INBOUND_LIMIT_PER_ADDRESS_PER_HOUR, DEFAULT_INBOUND_LIMITS.perAddressPerHour) };
}

/**
 * The inbound handler's dependencies on Supabase (service role: there is no signed-in user on a webhook).
 * Every write names the one tenant the address resolved to.
 */
export function supabaseInboundDeps(service: SupabaseClient, env: Record<string, string | undefined> = process.env): InboundDeps {
  const user = env.POSTMARK_INBOUND_USER?.trim();
  const password = env.POSTMARK_INBOUND_PASSWORD?.trim();
  return {
    credentials: user && password ? { user, password } : null,
    domain: inboundDomain(env.INBOUND_EMAIL_DOMAIN),
    limits: inboundLimitsFromEnv(env),

    async tenantByToken(token) {
      const { data, error } = await service.from("tenants").select("id, intake_enabled").eq("inbound_token", token).limit(2);
      if (error) throw new PersistenceError("the tenant", error.code, "load");
      // inbound_token is unique, so this is one row or none; anything else is treated as no match. An
      // organisation whose intake was stopped (offboarding), or that does not have accounts payable (module
      // entitlements: none, suspended or ended), answers exactly like an unknown address: nothing is stored.
      if (data?.length !== 1 || data[0].intake_enabled === false) return null;
      if (!(await tenantHasModule(service, data[0].id as string, "ap"))) return null;
      return { id: data[0].id as string };
    },

    async claimMessage({ tenantId, providerMessageId, fromAddress, emailMessageHash }) {
      const { data: inserted, error } = await service
        .from("inbound_messages")
        .upsert(
          { tenant_id: tenantId, provider: "postmark", provider_message_id: providerMessageId, from_address: fromAddress, email_message_hash: emailMessageHash, status: "receiving" },
          { onConflict: "tenant_id,provider,provider_message_id", ignoreDuplicates: true },
        )
        .select("id");
      if (error) throw new PersistenceError("the inbound message", error.code);
      if (inserted?.length) return { id: inserted[0].id as string, state: "new" };
      const { data: existing, error: loadError } = await service
        .from("inbound_messages")
        .select("id, status")
        .eq("tenant_id", tenantId)
        .eq("provider", "postmark")
        .eq("provider_message_id", providerMessageId)
        .single();
      if (loadError) throw new PersistenceError("the inbound message", loadError.code, "load");
      return { id: existing.id as string, state: existing.status === "receiving" ? "resume" : "done" };
    },

    async sameEmailSeen(tenantId, emailMessageHash, selfId) {
      const { count, error } = await service
        .from("inbound_messages")
        .select("id", { count: "exact", head: true })
        .eq("tenant_id", tenantId)
        .eq("email_message_hash", emailMessageHash)
        .neq("id", selfId)
        .in("status", ["processed", "too_large", "ignored", "duplicate", "forwarding_confirmation"]);
      if (error) throw new PersistenceError("earlier emails", error.code, "load");
      return (count ?? 0) > 0;
    },

    async countRecent(tenantId, sinceIso, selfId) {
      const { count, error } = await service
        .from("inbound_messages")
        .select("id", { count: "exact", head: true })
        .eq("tenant_id", tenantId)
        .gte("received_at", sinceIso)
        .neq("id", selfId);
      if (error) throw new PersistenceError("recent emails", error.code, "load");
      return count ?? 0;
    },

    async claimAttachment({ tenantId, sha256, messageRowId, invoiceId }) {
      // A file already uploaded by hand, or already read from another email.
      const { data: twin, error: twinError } = await service.from("invoices").select("id").eq("tenant_id", tenantId).eq("file_sha256", sha256).neq("id", invoiceId).limit(1);
      if (twinError) throw new PersistenceError("earlier invoices", twinError.code, "load");
      if (twin?.length) return { duplicateOf: twin[0].id as string };
      // The claim itself: unique per tenant and hash, so two deliveries at once cannot both win.
      const { data: inserted, error } = await service
        .from("inbound_attachments")
        .upsert({ tenant_id: tenantId, sha256, inbound_message_id: messageRowId, invoice_id: invoiceId }, { onConflict: "tenant_id,sha256", ignoreDuplicates: true })
        .select("invoice_id");
      if (error) throw new PersistenceError("the attachment", error.code);
      if (inserted?.length) return { duplicateOf: null };
      const { data: existing, error: loadError } = await service.from("inbound_attachments").select("invoice_id").eq("tenant_id", tenantId).eq("sha256", sha256).single();
      if (loadError) throw new PersistenceError("the attachment", loadError.code, "load");
      // Claimed by this same invoice on an earlier, unfinished delivery: carry on.
      return { duplicateOf: existing.invoice_id === invoiceId ? null : (existing.invoice_id as string) };
    },

    async storeInvoice({ tenantId, invoiceId, messageRowId, bytes, mime }) {
      const path = invoicePath(tenantId, invoiceId);
      const { error: upError } = await service.storage.from(INVOICE_BUCKET).upload(path, bytes, { contentType: mime, upsert: true });
      if (upError) throw new Error("Could not store an emailed file.");
      // Always a pending invoice: the reading, checks and approval flow decide everything after this.
      const { error } = await service
        .from("invoices")
        .upsert({ id: invoiceId, tenant_id: tenantId, source: "email", file_path: path, status: "received", inbound_message_id: messageRowId }, { onConflict: "id", ignoreDuplicates: true });
      if (error) throw new PersistenceError("the emailed invoice", error.code);
    },

    async saveForwardingCode({ tenantId, messageRowId, code, forAddress }) {
      const { error } = await service
        .from("inbound_forwarding_codes")
        .upsert({ tenant_id: tenantId, inbound_message_id: messageRowId, provider: "gmail", code, for_address: forAddress }, { onConflict: "inbound_message_id", ignoreDuplicates: true });
      if (error) throw new PersistenceError("the forwarding code", error.code);
    },

    async finishMessage(messageRowId, tenantId, o) {
      const { data, error } = await service
        .from("inbound_messages")
        .update({ status: o.status, reason: o.reason?.slice(0, 2000) ?? null, attachment_count: Math.min(o.attachmentCount, 32_767), accepted_count: o.acceptedCount })
        .eq("id", messageRowId)
        .eq("tenant_id", tenantId)
        .eq("status", "receiving")
        .select("id");
      if (error) throw new PersistenceError("the inbound message", error.code);
      return (data?.length ?? 0) > 0;
    },

    async logEvent(tenantId, type, detail) {
      await recordSystemEvent(service, { tenantId, type, detail });
    },

    async queueIntake(tenantId, invoiceIds) {
      for (const id of invoiceIds) await enqueueJob(service, { tenantId, type: "invoice.intake", payload: { invoiceId: id }, idempotencyKey: `invoice.intake:${id}` });
    },

    logUnrouted(reason) {
      console.warn(`[inbound] email not delivered to any organisation: ${reason}`);
    },
  };
}
