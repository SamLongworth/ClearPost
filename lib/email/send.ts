import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { EmailConfigError, isInvitationLink, isOpenOnlyLink } from "./links";
import { renderEmail, type EmailTemplate } from "./templates";

/*
  The one way the app sends email. Every message is rendered from a fixed template (templates.ts), checked,
  and recorded in email_outbox. A transport then delivers it:
    - "outbox" (the only one until Week 4 stage D): records it with state "outbox" and sends nothing. In
      development, /dev/outbox shows it.
    - "postmark": stage D. Not available yet; choosing it is a configuration error, never a silent drop.
  There are no attachments: the message type has no field for one.
*/

export type OutboundEmail = EmailTemplate & {
  tenantId: string;
  to: { userId: string; address: string };
  invoiceId: string | null;
  requestId: string | null;
  /** The app's base address, to check the link is an open-only page link (links.ts). */
  base: string;
};

export type Transport = "outbox";

export function transportFromEnv(env: Record<string, string | undefined> = process.env): Transport {
  const t = (env.EMAIL_TRANSPORT ?? "outbox").trim();
  if (t === "outbox" || t === "") return "outbox";
  throw new EmailConfigError(`EMAIL_TRANSPORT must be "outbox" until real sending is added (Week 4, stage D).`);
}

const ADDRESS = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;

/** Renders, checks and records an email. Returns the outbox row id. */
export async function sendEmail(service: SupabaseClient, email: OutboundEmail, transport: Transport = transportFromEnv()): Promise<string> {
  const rendered = renderEmail(email);
  const linkOk = email.template === "budget_holder_invitation" ? isInvitationLink(rendered.link, email.base) : isOpenOnlyLink(rendered.link, email.base);
  if (!linkOk) throw new EmailConfigError("An email link must be a Clearpost page link with an id and nothing else.");
  const address = email.to.address.trim();
  if (!ADDRESS.test(address) || address.length > 320) throw new EmailConfigError("The recipient has no usable email address.");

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
      // The outbox transport delivers nothing: the row is the message.
      state: transport === "outbox" ? "outbox" : "queued",
    })
    .select("id")
    .single();
  if (error || !data) throw new Error("Could not record the email.");
  return data.id as string;
}
