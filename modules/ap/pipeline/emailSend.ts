import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appBase, invoiceLink, portalLink } from "@/lib/email/links";
import { sendEmail, transportFromEnv } from "@/lib/email/send";
import { PersistenceError } from "@/lib/jobs/errors";
import { emailSupplierName } from "@/modules/notifications/notify";

/*
  The email.send job, queued by the database's department-approval functions (migration 0030) after the
  decision commits, so a failed email never undoes a decision. It decides who gets the email, reads ONLY the
  invoice number and supplier name, builds the open-only link, and records the email once:
    approval_requested -> the budget holder, link to their request in the portal (skipped if no longer pending)
    approval_cancelled -> the budget holder, link to their request in the portal
    approval_decided   -> the requester, link to the invoice in the AP app
  A recipient who is no longer a member of the organisation gets nothing, except the cancellation notice: a
  budget holder who was removed is still told their pending requests were cancelled (number, supplier and a
  portal link they can no longer open; nothing else).
*/

export type EmailJobTemplate = "approval_requested" | "approval_cancelled" | "approval_decided";
const TEMPLATES: EmailJobTemplate[] = ["approval_requested", "approval_cancelled", "approval_decided"];

type RequestRow = { id: string; tenant_id: string; invoice_id: string; requested_by: string; assignee: string; state: string };

export type EmailJobDeps = { base: string; addressOf: (userId: string) => Promise<string | null> };

export function defaultEmailJobDeps(service: SupabaseClient): EmailJobDeps {
  return {
    base: appBase(),
    addressOf: async (userId) => {
      const { data, error } = await service.auth.admin.getUserById(userId);
      if (error) throw new Error("Could not look up the recipient.");
      return data.user?.email ?? null;
    },
  };
}

export async function runEmailSend(service: SupabaseClient, payload: Record<string, unknown>, tenantId: string, deps: EmailJobDeps): Promise<"sent" | "skipped"> {
  const template = payload.template as EmailJobTemplate;
  const requestId = String(payload.requestId ?? "");
  if (!TEMPLATES.includes(template)) return "skipped";
  transportFromEnv(); // a misconfigured transport fails the job visibly, before anything else

  const { data, error } = await service
    .from("approval_requests")
    .select("id, tenant_id, invoice_id, requested_by, assignee, state")
    .eq("id", requestId)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw new PersistenceError("the approval request", error.code, "load");
  const req = data as RequestRow | null;
  if (!req) return "skipped";
  if (template === "approval_requested" && req.state !== "pending") return "skipped"; // cancelled or decided already
  if (template === "approval_decided" && req.state !== "approved" && req.state !== "rejected") return "skipped";

  // Once per request and template, however often the job runs.
  const { data: existing, error: exErr } = await service.from("email_outbox").select("id").eq("request_id", req.id).eq("template", template).limit(1);
  if (exErr) throw new PersistenceError("the email outbox", exErr.code, "load");
  if (existing?.length) return "skipped";

  const recipient = template === "approval_decided" ? req.requested_by : req.assignee;
  if (template !== "approval_cancelled") {
    const { data: member } = await service.from("memberships").select("user_id").eq("tenant_id", req.tenant_id).eq("user_id", recipient).maybeSingle();
    if (!member) return "skipped";
  }
  const address = await deps.addressOf(recipient);
  if (!address) return "skipped";

  // Only the invoice number and the supplier's name are read for an email (the Xero name when matched).
  const { data: inv, error: invErr } = await service.from("invoices").select("invoice_number, supplier_name_raw, supplier_id").eq("id", req.invoice_id).eq("tenant_id", req.tenant_id).single();
  if (invErr || !inv) throw new PersistenceError("the invoice", invErr?.code, "load");
  const data_ = {
    invoiceNumber: inv.invoice_number as string | null,
    supplier: await emailSupplierName(service, req.tenant_id, inv.supplier_id as string | null, inv.supplier_name_raw as string | null),
    link: template === "approval_decided" ? invoiceLink(deps.base, req.invoice_id) : portalLink(deps.base, req.id),
  };

  const common = { tenantId: req.tenant_id, to: { userId: recipient, address }, invoiceId: req.invoice_id, requestId: req.id, base: deps.base };
  if (template === "approval_decided") {
    await sendEmail(service, { ...common, template, data: data_, outcome: req.state as "approved" | "rejected" });
  } else {
    await sendEmail(service, { ...common, template, data: data_ });
  }
  return "sent";
}
