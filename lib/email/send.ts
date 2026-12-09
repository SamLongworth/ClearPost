import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { EmailConfigError, isInvitationLink, isOpenOnlyLink } from "./links";
import { isReservedAddress, postmarkConfigFromEnv } from "./postmark";
import { renderEmail, type EmailTemplate } from "./templates";

/*
  The one way the app sends email. Every message is rendered from a fixed template (templates.ts), checked,
  and recorded in email_outbox. A transport then delivers it:
    - "outbox": records it with state "outbox" and sends nothing. In development, /dev/outbox shows it.
    - "postmark" (stage D): records it as "queued" and queues an email.deliver job, which sends it through
      Postmark (lib/email/deliver.ts) and retries if Postmark or the network has a problem. A reserved test
      address (example.com, .test, ...) is recorded as "suppressed" and never sent.
  A dedupe key makes an email once-only per organisation (an event and a recipient), however often the job
  that sends it runs. There are no attachments: the message type has no field for one.
*/

export type OutboundEmail = EmailTemplate & {
  tenantId: string;
  to: { userId: string; address: string };
  invoiceId: string | null;
  requestId: string | null;
  /** The app's base address, to check the link is an open-only page link (links.ts). */
  base: string;
  /** Once-only key within the organisation, for example "posting_failed:<invoice>:<attempt>:<user>". */
  dedupeKey?: string;
};

export type Transport = "outbox" | "postmark";

export function transportFromEnv(env: Record<string, string | undefined> = process.env): Transport {
  const t = (env.EMAIL_TRANSPORT ?? "outbox").trim();
  if (t === "outbox" || t === "") return "outbox";
  if (t === "postmark") {
    if (!postmarkConfigFromEnv(env)) throw new EmailConfigError("EMAIL_TRANSPORT is postmark, but POSTMARK_SERVER_TOKEN or POSTMARK_FROM_ADDRESS is missing or invalid.");
    return "postmark";
  }
  throw new EmailConfigError('EMAIL_TRANSPORT must be "outbox" or "postmark".');
}

const ADDRESS = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;

/** Renders, checks and records an email (and, with Postmark, queues its delivery). Returns the outbox row id. */
export async function sendEmail(service: SupabaseClient, email: OutboundEmail, transport: Transport = transportFromEnv()): Promise<string> {
  const rendered = renderEmail(email);
  const oneTime = email.template === "budget_holder_invitation" || email.template === "staff_invitation" || email.template === "password_reset";
  const linkOk = oneTime ? isInvitationLink(rendered.link, email.base) : isOpenOnlyLink(rendered.link, email.base);
  if (!linkOk) throw new EmailConfigError("An email link must be a Clearpost page link with an id and nothing else.");
  const address = email.to.address.trim();
  if (!ADDRESS.test(address) || address.length > 320) throw new EmailConfigError("The recipient has no usable email address.");

  if (email.dedupeKey) {
    const { data: existing, error: exErr } = await service.from("email_outbox").select("id").eq("tenant_id", email.tenantId).eq("dedupe_key", email.dedupeKey).limit(1);
    if (exErr) throw new EmailConfigError("Could not check whether this email was already sent.");
    if (existing?.length) return existing[0].id as string;
  }

  const state = transport === "outbox" ? "outbox" : isReservedAddress(address) ? "suppressed" : "queued";
  const { data, error } = await service
    .from("email_outbox")
    .insert({
      tenant_id: email.tenantId,
      template: email.template,
      to_user_id: email.to.userId,
      to_address: address,
      subject: rendered.subject,
      body_text: rendered.text,
      link: rendered.link,
      invoice_id: email.invoiceId,
      request_id: email.requestId,
      dedupe_key: email.dedupeKey ?? null,
      state,
      error: state === "suppressed" ? "Reserved test address: never sent." : null,
    })
    .select("id")
    .single();
  if (error?.code === "23505" && email.dedupeKey) {
    // Another run recorded it at the same moment: that one is the email.
    const { data: twin } = await service.from("email_outbox").select("id").eq("tenant_id", email.tenantId).eq("dedupe_key", email.dedupeKey).single();
    if (twin) return twin.id as string;
  }
  if (error || !data) throw new Error("Could not record the email.");
  if (state === "queued") {
    await enqueueJob(service, { tenantId: email.tenantId, type: "email.deliver", payload: { emailId: data.id }, idempotencyKey: `email.deliver:${data.id}` });
  }
  return data.id as string;
}
