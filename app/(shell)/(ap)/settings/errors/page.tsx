import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { requireModule } from "@/lib/tenancy/entitlements";

export const metadata: Metadata = { title: "Errors" };

const JOB_LABEL: Record<string, string> = {
  "invoice.intake": "Receiving a document",
  "invoice.extract": "Reading a document",
  "invoice.check": "Running the checks",
  "invoice.post": "Posting to Xero",
  "xero.sync": "Syncing from Xero",
  "xero.keepalive": "Keeping the Xero connection alive",
  "email.send": "Preparing an approval email",
  "email.deliver": "Sending an email",
  "notify.send": "Preparing a notification email",
};

const EMAIL_LABEL: Record<string, string> = {
  approval_requested: "Approval request",
  approval_cancelled: "Approval request cancelled",
  approval_decided: "Approval decision",
  budget_holder_invitation: "Budget holder invitation",
  invoice_assigned: "Assigned to you",
  posting_failed: "Posting to Xero failed",
  approval_digest: "Daily digest",
  xero_reconnect: "Reconnect Xero",
  xero_bank_change: "Bank details changed in Xero",
};

type FailedEmail = { id: string; template: string; to_address: string; error: string | null; created_at: string; invoice_id: string | null };

type DeadJob = { id: string; type: string; payload: { invoiceId?: unknown } | null; attempts: number; last_error: string | null; finished_at: string | null };
type FailedInvoice = { id: string; supplier_name_raw: string | null; invoice_number: string | null; error: string | null; updated_at: string };

/**
 * Background work that stopped and needs a person (admins only): invoices whose posting failed, and jobs
 * that used up their attempts. Jobs are not readable by users, so they are read here with the service
 * role, filtered to this tenant, after the role check. Messages are our own safe sentences.
 */
export default async function ErrorsPage() {
  const ctx = await requireModule("ap");
  if (ctx.role !== "admin") notFound();
  const supabase = await createClient();
  const [failed, dead, emails] = await Promise.all([
    supabase.from("invoices").select("id, supplier_name_raw, invoice_number, error, updated_at").eq("tenant_id", ctx.tenant.id).eq("status", "failed").order("updated_at", { ascending: false }).limit(100),
    createServiceClient()
      .from("jobs")
      .select("id, type, payload, attempts, last_error, finished_at")
      .eq("tenant_id", ctx.tenant.id)
      .eq("status", "dead")
      .order("finished_at", { ascending: false })
      .limit(100),
    // The outbox is server only: read with the service role, this tenant only, after the admin check above.
    createServiceClient()
      .from("email_outbox")
      .select("id, template, to_address, error, created_at, invoice_id")
      .eq("tenant_id", ctx.tenant.id)
      .eq("state", "failed")
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  const emailRows = (emails.data ?? []) as FailedEmail[];
  const failedRows = (failed.data ?? []) as FailedInvoice[];
  const deadRows = (dead.data ?? []) as DeadJob[];

  return (
    <div className="flex flex-col gap-5 px-8 py-6">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Errors</h1>
        <p className="m-0 text-muted">Work that stopped and needs someone to look at it.</p>
      </div>

      <section aria-label="Failed postings" className="rounded-panel border border-line bg-surface">
        <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Invoices that could not be posted to Xero</h2>
        {failedRows.length === 0 ? (
          <p className="m-0 px-4 py-3 text-muted">None.</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {failedRows.map((r) => (
              <li key={r.id} className="flex flex-col gap-0.5 border-t border-divider px-4 py-2 first:border-t-0">
                <Link href={`/review-queue/${r.id}`} className="font-medium">
                  {r.supplier_name_raw ?? "Unknown supplier"} {r.invoice_number ? `(${r.invoice_number})` : ""}
                </Link>
                <span className="text-[12px] leading-normal text-muted">{r.error}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Stopped background jobs" className="rounded-panel border border-line bg-surface">
        <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Background jobs that stopped after their last attempt</h2>
        {deadRows.length === 0 ? (
          <p className="m-0 px-4 py-3 text-muted">None.</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {deadRows.map((j) => {
              const invoiceId = typeof j.payload?.invoiceId === "string" ? j.payload.invoiceId : null;
              return (
                <li key={j.id} className="flex flex-col gap-0.5 border-t border-divider px-4 py-2 first:border-t-0">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="font-medium">{JOB_LABEL[j.type] ?? j.type}</span>
                    {invoiceId && <Link href={`/review-queue/${invoiceId}`}>Open invoice</Link>}
                    <span className="ml-auto text-[12px] tabular-nums text-muted">
                      {j.finished_at ? formatDateTime(j.finished_at) : ""} {`after ${j.attempts} attempt${j.attempts === 1 ? "" : "s"}`}
                    </span>
                  </div>
                  <span className="text-[12px] leading-normal text-muted">{j.last_error ?? "No reason recorded."}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-label="Emails not sent" className="rounded-panel border border-line bg-surface">
        <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Emails that could not be sent</h2>
        {emailRows.length === 0 ? (
          <p className="m-0 px-4 py-3 text-muted">None.</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {emailRows.map((e) => (
              <li key={e.id} className="flex flex-col gap-0.5 border-t border-divider px-4 py-2 first:border-t-0">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-medium">{EMAIL_LABEL[e.template] ?? e.template}</span>
                  <span className="[overflow-wrap:anywhere]">to {e.to_address}</span>
                  {e.invoice_id && <Link href={`/review-queue/${e.invoice_id}`}>Open invoice</Link>}
                  <span className="ml-auto text-[12px] tabular-nums text-muted">{formatDateTime(e.created_at)}</span>
                </div>
                <span className="text-[12px] leading-normal text-muted">{e.error ?? "No reason recorded."}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
