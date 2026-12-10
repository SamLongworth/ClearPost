import type { SupabaseClient } from "@supabase/supabase-js";

/*
  Audit log helpers. invoice_events is append-only.

  - recordUserEvent: for actions a signed-in person takes. Goes through log_event() with
    the person's own session, so the database takes the actor from auth.uid() and
    requires an MFA-verified session.
  - recordSystemEvent: for the worker and webhooks, using the service-role client.

  `summary` is the one plain-English line shown in activity lists. Never put tokens,
  bank details or invoice contents in `detail`.
*/

export type AuditDetail = { summary: string } & Record<string, string | number | boolean | null>;

export async function recordUserEvent(
  userClient: SupabaseClient,
  event: { tenantId: string; invoiceId?: string | null; type: string; detail: AuditDetail },
): Promise<void> {
  const { error } = await userClient.rpc("log_event", {
    p_tenant: event.tenantId,
    p_invoice: event.invoiceId ?? null,
    p_event_type: event.type,
    p_detail: event.detail,
  });
  if (error) throw new Error(`Could not write audit event ${event.type}.`);
}

export async function recordSystemEvent(
  service: SupabaseClient,
  event: { tenantId: string; invoiceId?: string | null; type: string; detail: AuditDetail },
): Promise<void> {
  const { error } = await service.from("invoice_events").insert({
    tenant_id: event.tenantId,
    invoice_id: event.invoiceId ?? null,
    actor_type: "system",
    actor_id: null,
    event_type: event.type,
    detail: event.detail,
  });
  if (error) throw new Error(`Could not write audit event ${event.type}.`);
}
