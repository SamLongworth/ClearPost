import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { tenantHasModule } from "@/lib/tenancy/tenantHasModule";
import { inboundDomain, routeEmail } from "./address";
import { senderEmail } from "./gmail";

/*
  Emails Postmark could not deliver to Clearpost (docs/inbound-email.md, "Oversized messages"). When our webhook
  refuses a message before our code runs (most often Vercel's 4.5 MB request limit) or keeps failing, Postmark
  retries and then marks the message failed. Nobody would know. On each scheduled worker run this asks Postmark's
  messages API for failed inbound messages, works out which client each was for (the same routing as intake),
  and records it once in that client's inbound log with a plain reason and an alert on the review queue.
  Nothing of the message is kept beyond what intake keeps: sender, attachment count, the reason. Never the subject.

  To confirm with the first real failed message: the list endpoint's status filter ("failed") and field names
  (OriginalRecipient, To, Cc, Attachments) come from Postmark's documentation.
*/

export const POSTMARK_INBOUND_LIST = "https://api.postmarkapp.com/messages/inbound";

export const UNDELIVERED_REASON =
  "The email service could not deliver this email to Clearpost after several tries, most often because it is over the size limit (about 3 MB of attachments). Nothing in it was read. Ask the sender to send the invoice again as a smaller file, or upload it in Clearpost.";

type FailedMessage = Record<string, unknown> & { MessageID?: unknown; Attachments?: unknown };

export type ReconcileDeps = { token: string; domain: string; fetchImpl?: typeof fetch };

export function reconcileDepsFromEnv(env: Record<string, string | undefined> = process.env): ReconcileDeps | null {
  const token = env.POSTMARK_SERVER_TOKEN?.trim() ?? "";
  const domain = inboundDomain(env.INBOUND_EMAIL_DOMAIN);
  if ((env.EMAIL_TRANSPORT ?? "").trim() !== "postmark" || !/^[A-Za-z0-9-]{20,100}$/.test(token) || !domain) return null;
  return { token, domain };
}

/** Records each failed inbound message once. Returns how many were newly recorded. */
export async function reconcileUndelivered(service: SupabaseClient, deps: ReconcileDeps): Promise<number> {
  const res = await (deps.fetchImpl ?? fetch)(`${POSTMARK_INBOUND_LIST}?count=100&offset=0&status=failed`, {
    headers: { Accept: "application/json", "X-Postmark-Server-Token": deps.token },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Postmark's message list answered HTTP ${res.status}.`);
  const body = (await res.json()) as { InboundMessages?: unknown };
  const messages = Array.isArray(body.InboundMessages) ? (body.InboundMessages as FailedMessage[]) : [];
  let recorded = 0;
  for (const m of messages) {
    const id = typeof m.MessageID === "string" ? m.MessageID.trim().slice(0, 200) : "";
    if (!id) continue;
    const route = routeEmail(m, deps.domain);
    if (!route.ok) continue;
    const { data: tenant } = await service.from("tenants").select("id, intake_enabled").eq("inbound_token", route.token).maybeSingle();
    if (!tenant || tenant.intake_enabled === false) continue;
    if (!(await tenantHasModule(service, tenant.id as string, "ap"))) continue; // no accounts payable: not recorded
    const attachments = Array.isArray(m.Attachments) ? m.Attachments.length : 0;
    const row = { tenant_id: tenant.id, provider: "postmark", provider_message_id: id, from_address: senderEmail(m), attachment_count: Math.min(attachments, 32_767), accepted_count: 0, status: "error", reason: UNDELIVERED_REASON };
    const { data: inserted, error } = await service.from("inbound_messages").upsert(row, { onConflict: "tenant_id,provider,provider_message_id", ignoreDuplicates: true }).select("id");
    if (error) throw new Error("Could not record an undelivered email.");
    let messageRow = inserted?.[0]?.id as string | undefined;
    if (!messageRow) {
      // Already known: only a delivery that started but never finished is turned into this failure.
      const { data: updated } = await service.from("inbound_messages").update({ status: "error", reason: UNDELIVERED_REASON }).eq("tenant_id", tenant.id).eq("provider", "postmark").eq("provider_message_id", id).eq("status", "receiving").select("id");
      messageRow = updated?.[0]?.id as string | undefined;
    }
    if (!messageRow) continue;
    await recordSystemEvent(service, { tenantId: tenant.id as string, type: "email.dropped", detail: { summary: `Email not delivered: ${UNDELIVERED_REASON}`, inbound_message_id: messageRow, attachments } });
    recorded++;
  }
  return recorded;
}
