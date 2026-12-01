import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { PersistenceError } from "@/lib/jobs/errors";
import { INVOICE_BUCKET, invoicePath } from "@/lib/storage/invoices";
import type { InboundDeps } from "./handler";

/** The inbound handler's dependencies on Supabase (service role: there is no signed-in user on a webhook). */
export function supabaseInboundDeps(service: SupabaseClient, env: Record<string, string | undefined> = process.env): InboundDeps {
  const user = env.POSTMARK_INBOUND_USER?.trim();
  const password = env.POSTMARK_INBOUND_PASSWORD?.trim();
  return {
    credentials: user && password ? { user, password } : null,

    async tenantByToken(token) {
      const { data, error } = await service.from("tenants").select("id").eq("inbound_token", token).maybeSingle();
      if (error) throw new PersistenceError("the tenant", error.code, "load");
      return data ? { id: data.id as string } : null;
    },

    async alreadyHandled(tenantId, providerMessageId) {
      const { data, error } = await service.from("inbound_messages").select("id").eq("tenant_id", tenantId).eq("provider", "postmark").eq("provider_message_id", providerMessageId).maybeSingle();
      if (error) throw new PersistenceError("the inbound message", error.code, "load");
      return data !== null;
    },

    async storeInvoice({ tenantId, invoiceId, bytes, mime }) {
      const path = invoicePath(tenantId, invoiceId);
      const { error: upError } = await service.storage.from(INVOICE_BUCKET).upload(path, bytes, { contentType: mime, upsert: true });
      if (upError) throw new Error("Could not store an emailed file.");
      const { error } = await service
        .from("invoices")
        .upsert({ id: invoiceId, tenant_id: tenantId, source: "email", file_path: path, status: "received" }, { onConflict: "id", ignoreDuplicates: true });
      if (error) throw new PersistenceError("the emailed invoice", error.code);
    },

    async recordMessage(r, invoiceIds) {
      const { data, error } = await service
        .from("inbound_messages")
        .upsert(
          {
            tenant_id: r.tenantId,
            provider: "postmark",
            provider_message_id: r.providerMessageId,
            from_address: r.fromAddress,
            attachment_count: r.attachmentCount,
            accepted_count: r.acceptedCount,
            status: r.status,
            reason: r.reason,
          },
          { onConflict: "tenant_id,provider,provider_message_id" },
        )
        .select("id")
        .single();
      if (error) throw new PersistenceError("the inbound message", error.code);
      if (invoiceIds.length) {
        const { error: linkError } = await service.from("invoices").update({ inbound_message_id: data.id }).in("id", invoiceIds).eq("tenant_id", r.tenantId);
        if (linkError) throw new PersistenceError("the emailed invoices", linkError.code);
      }
    },

    async queueIntake(tenantId, invoiceIds) {
      for (const id of invoiceIds) await enqueueJob(service, { tenantId, type: "invoice.intake", payload: { invoiceId: id }, idempotencyKey: `invoice.intake:${id}` });
    },
  };
}
