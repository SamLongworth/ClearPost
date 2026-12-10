import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PersistenceError } from "@/lib/jobs/errors";
import { tenantHasModule } from "@/lib/tenancy/tenantHasModule";
import { deliverViaPostmark, EmailDeliveryError, postmarkConfigFromEnv, type PostmarkConfig } from "./postmark";

/*
  The email.deliver job (stage D): sends one queued outbox email through Postmark.
    - sent:   state "sent", Postmark's message id kept; the body and the link are cleared, because only that an
              email was sent (its type, recipient and time) is kept, never what it said.
    - failed: state "failed" with our own reason (Postmark's error code only), shown on the Errors page.
    - retry:  the job fails, so the queue tries again with backoff; after the last attempt the email is marked
              failed (lib/jobs/queue.ts).
  Safe to run twice: anything not "queued" is left alone.
*/

export type DeliverDeps = { config: PostmarkConfig | null; fetchImpl?: typeof fetch };

export const defaultDeliverDeps = (): DeliverDeps => ({ config: postmarkConfigFromEnv() });

export async function runDeliver(service: SupabaseClient, emailId: string, tenantId: string, deps: DeliverDeps): Promise<"sent" | "failed" | "skipped"> {
  const { data: row, error } = await service
    .from("email_outbox")
    .select("id, tenant_id, state, template, to_address, subject, body_text, attempts")
    .eq("id", emailId)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw new PersistenceError("the email", error.code, "load");
  if (!row || row.state !== "queued") return "skipped";
  // An accounts payable email for an organisation whose module is now off is not sent (review Tier 2, T2.3).
  if (!["staff_invitation", "password_reset"].includes(row.template as string) && !(await tenantHasModule(service, tenantId, "ap"))) {
    await service.from("email_outbox").update({ state: "suppressed", error: "Not sent: accounts payable was suspended or ended." }).eq("id", row.id).eq("tenant_id", tenantId).eq("state", "queued");
    return "skipped";
  }
  if (!deps.config) throw new EmailDeliveryError("Email sending is not configured: POSTMARK_SERVER_TOKEN or POSTMARK_FROM_ADDRESS is missing.");

  const outcome = await deliverViaPostmark(deps.config, { to: row.to_address, subject: row.subject, text: row.body_text, tag: row.template }, deps.fetchImpl);
  const attempts = Math.min(32_000, (row.attempts as number) + 1);
  const update =
    outcome.kind === "sent"
      ? { state: "sent", sent_at: new Date().toISOString(), provider_message_id: outcome.messageId, body_text: "", link: null, link_cleared: true, error: null, attempts }
      : outcome.kind === "failed"
        ? { state: "failed", error: outcome.reason.slice(0, 300), attempts }
        : { error: outcome.reason.slice(0, 300), attempts };
  const { error: upError } = await service.from("email_outbox").update(update).eq("id", row.id).eq("tenant_id", tenantId).eq("state", "queued");
  if (upError) throw new PersistenceError("the email", upError.code);
  if (outcome.kind === "retry") throw new EmailDeliveryError(outcome.reason);
  return outcome.kind;
}

/** After the job's last attempt: the email is marked failed, so it shows on the Errors page. */
export async function failExhaustedEmail(service: SupabaseClient, emailId: string, tenantId: string): Promise<void> {
  await service
    .from("email_outbox")
    .update({ state: "failed", error: "Could not be delivered after several attempts." })
    .eq("id", emailId)
    .eq("tenant_id", tenantId)
    .eq("state", "queued");
}
