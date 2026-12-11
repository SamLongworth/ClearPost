import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isAdmin } from "@/lib/auth/roles";
import { formatDateTime } from "@/lib/format";
import { inboundDomain, intakeAddress, TOKEN_RE } from "@/lib/inbound/address";
import { createClient } from "@/lib/supabase/server";
import { requireModule } from "@/lib/tenancy/entitlements";
import { CopyButton } from "@/components/ui/CopyButton";
import { NewIntakeAddressButton } from "@/modules/settings/NewIntakeAddressButton";
import { RestoreDroppedButton } from "@/modules/settings/RestoreDroppedButton";

export const metadata: Metadata = { title: "Email intake" };

const STATUS_TEXT: Record<string, string> = {
  receiving: "Being received",
  processed: "Accepted",
  too_large: "Partly read: files too large",
  ignored: "Dropped: no invoice files",
  too_many_attachments: "Dropped: too many files",
  rate_limited: "Dropped: hourly limit",
  duplicate: "Duplicate: nothing new",
  forwarding_confirmation: "Gmail confirmation code",
  error: "Error",
};

type Message = { id: string; received_at: string; from_address: string | null; status: string; reason: string | null; accepted_count: number };
type Code = { code: string; for_address: string | null; received_at: string };
type Dropped = { id: string; discarded_at: string; supplier_name_raw: string | null; invoice_number: string | null; doc_type: string | null };
const DOC_TYPE_TEXT: Record<string, string> = { statement: "A statement", other: "Not an invoice" };
const DROPPED_KEEP_DAYS = 30;
/** The start of the 30 days dropped documents are kept (read once per request). */
const droppedKeptSince = (): string => new Date(Date.now() - DROPPED_KEEP_DAYS * 86_400_000).toISOString();

/**
 * Admins only: this organisation's intake address (read through inbound_token_for_admin, which the database
 * allows only for admins with two-step verification), Gmail forwarding codes (row-level security: this
 * organisation's admins only), the setup notes for Gmail and Microsoft 365, and the last emails received.
 */
export default async function EmailIntakePage() {
  const ctx = await requireModule("ap");
  if (!isAdmin(ctx.role)) notFound();
  const supabase = await createClient();
  const domain = inboundDomain(process.env.INBOUND_EMAIL_DOMAIN);
  const keptSince = droppedKeptSince();
  const [{ data: token }, { data: codes }, { data: messages }, { data: dropped }] = await Promise.all([
    supabase.rpc("inbound_token_for_admin", { p_tenant: ctx.tenant.id }),
    supabase.from("inbound_forwarding_codes").select("code, for_address, received_at").eq("tenant_id", ctx.tenant.id).order("received_at", { ascending: false }).limit(3),
    supabase.from("inbound_messages").select("id, received_at, from_address, status, reason, accepted_count").eq("tenant_id", ctx.tenant.id).order("received_at", { ascending: false }).limit(25),
    // Documents dropped as "not an invoice" in the last 30 days whose file is still kept (migration 0052).
    supabase
      .from("invoices")
      .select("id, discarded_at, supplier_name_raw, invoice_number, doc_type")
      .eq("tenant_id", ctx.tenant.id)
      .not("discarded_at", "is", null)
      .gte("discarded_at", keptSince)
      .not("file_path", "is", null)
      .is("file_deleted_at", null)
      .order("discarded_at", { ascending: false })
      .limit(100),
  ]);
  const address = domain && typeof token === "string" && TOKEN_RE.test(token) ? intakeAddress(token, domain) : null;
  const latestCode = ((codes ?? []) as Code[])[0] ?? null;

  return (
    <div className="flex max-w-[960px] flex-col gap-5 px-8 py-6">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Email intake</h1>
        <p className="m-0 text-muted">
          Forward supplier invoices to your organisation&apos;s own address. PDF, PNG and JPEG attachments become invoices in the review queue, and go through the
          same reading, checks and approval as uploads. Nothing is posted to Xero without approval.
        </p>
      </div>

      <section aria-label="Your intake address" className="rounded-panel border border-line bg-surface p-4">
        <h2 className="m-0 mb-2 text-[13px] font-semibold">Your intake address</h2>
        {address ? (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <code className="break-all rounded-control border border-line bg-surface-subtle px-2 py-1 text-[13px]" data-testid="intake-address">
                {address}
              </code>
              <CopyButton value={address} label="Copy address" />
            </div>
            <p className="m-0 mt-2 text-[12px] text-muted">
              Keep it private: anyone who has it can send documents into your review queue (they still need approval). Up to 10 invoice files per email, 10 MB each,
              and 30 emails an hour. Statements and other documents that are not invoices are dropped automatically.
            </p>
            <div className="mt-3 flex flex-col gap-1 border-t border-divider pt-3">
              <p className="m-0 text-[12px] text-muted">If the address has leaked or receives unwanted mail, replace it. The old one stops working at once.</p>
              <NewIntakeAddressButton />
            </div>
          </>
        ) : (
          <p className="m-0 text-muted">Email intake is not set up on this environment yet.</p>
        )}
      </section>

      <section aria-label="Gmail" className="rounded-panel border border-line bg-surface p-4">
        <h2 className="m-0 mb-2 text-[13px] font-semibold">Forwarding from Gmail or Google Workspace</h2>
        <ol className="m-0 flex list-decimal flex-col gap-1 pl-5">
          <li>In Gmail, open Settings, See all settings, then Forwarding and POP/IMAP, and choose Add a forwarding address.</li>
          <li>Paste the address above. Gmail sends a confirmation code to it, and the code appears below within a minute.</li>
          <li>Type the code into Gmail, then choose to forward a copy of incoming mail (or create a filter that forwards only emails with attachments).</li>
        </ol>
        <div className="mt-3 rounded-control border border-line bg-surface-subtle px-3 py-2" aria-live="polite">
          {latestCode ? (
            <p className="m-0">
              Latest Gmail confirmation code: <strong className="tabular-nums" data-testid="gmail-code">{latestCode.code}</strong>
              {latestCode.for_address ? <> for {latestCode.for_address}</> : null}, received {formatDateTime(latestCode.received_at)}.
            </p>
          ) : (
            <p className="m-0 text-muted">No Gmail confirmation code has arrived yet. Refresh this page after adding the forwarding address. Codes are deleted after 7 days.</p>
          )}
        </div>
        <p className="m-0 mt-2 text-[12px] text-muted">
          Google Workspace: if the Add a forwarding address button is missing, your Workspace administrator has turned off automatic forwarding (Admin console, Apps,
          Google Workspace, Gmail, End User Access).
        </p>
      </section>

      <section aria-label="Microsoft 365" className="rounded-panel border border-line bg-surface p-4">
        <h2 className="m-0 mb-2 text-[13px] font-semibold">Forwarding from Microsoft 365 (Outlook)</h2>
        <p className="m-0">
          Microsoft 365 blocks automatic forwarding to outside addresses by default, so a forwarding rule on its own will not work: Outlook accepts the rule, but the
          forwarded emails are stopped and the sender may get a non-delivery report. Your Microsoft 365 administrator needs to allow it first:
        </p>
        <ol className="m-0 mt-2 flex list-decimal flex-col gap-1 pl-5">
          <li>
            In the Microsoft Defender portal, go to Email &amp; collaboration, Policies &amp; rules, Threat policies, Anti-spam, and create an outbound spam policy
            that applies only to the mailbox that receives invoices.
          </li>
          <li>Set its Automatic forwarding rules to On - Forwarding is enabled. Leave the default policy as it is, so no other mailbox can forward outside.</li>
          <li>
            In the Exchange admin center, check Mail flow, Remote domains: if the default remote domain does not allow automatic forwarding, add a remote domain for
            the address&apos;s domain{domain ? <> ({domain})</> : null} that does.
          </li>
          <li>Then, in that mailbox, create an Outlook rule that redirects (best) or forwards emails with attachments to the address above.</li>
        </ol>
        <p className="m-0 mt-2 text-[12px] text-muted">
          Changes to these policies can take up to an hour to apply. Microsoft 365 needs no confirmation code. Forwarding by hand works too, without any of
          this. &quot;Forward as attachment&quot; works when the email is attached as an .eml file; an Outlook item (.msg) cannot be read, so use Forward
          or Redirect instead.
        </p>
      </section>

      <section aria-label="Dropped documents" className="rounded-panel border border-line bg-surface">
        <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Dropped documents</h2>
        <p className="m-0 border-b border-divider px-4 py-2 text-[12px] text-muted">
          Emailed documents that were read as not being an invoice (statements, remittances, letters) are kept out of the review queue. They are kept here for{" "}
          {DROPPED_KEEP_DAYS} days so you can check them; restore one if it is really an invoice. After that they are deleted.
        </p>
        {((dropped ?? []) as Dropped[]).length === 0 ? (
          <p className="m-0 px-4 py-3 text-muted">Nothing dropped in the last {DROPPED_KEEP_DAYS} days.</p>
        ) : (
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="text-left text-muted">
                <th scope="col" className="px-4 py-2 font-medium">Dropped</th>
                <th scope="col" className="px-4 py-2 font-medium">Read as</th>
                <th scope="col" className="px-4 py-2 font-medium">From</th>
                <th scope="col" className="px-4 py-2 font-medium">Document</th>
                <th scope="col" className="px-4 py-2 font-medium">
                  <span className="sr-only">Restore</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {((dropped ?? []) as Dropped[]).map((d) => (
                <tr key={d.id} className="border-t border-divider align-top" data-testid={`dropped-${d.id}`}>
                  <td className="whitespace-nowrap px-4 py-2 tabular-nums">{formatDateTime(d.discarded_at)}</td>
                  <td className="px-4 py-2">{DOC_TYPE_TEXT[d.doc_type ?? ""] ?? "Not an invoice"}</td>
                  <td className="break-words px-4 py-2">
                    {d.supplier_name_raw ?? <span className="text-muted">not read</span>}
                    {d.invoice_number ? <span className="text-muted"> · {d.invoice_number}</span> : null}
                  </td>
                  <td className="px-4 py-2">
                    <a href={`/api/invoices/${d.id}/file`} target="_blank" rel="noreferrer">
                      Open
                    </a>
                  </td>
                  <td className="px-4 py-2 text-right">
                    <RestoreDroppedButton invoiceId={d.id} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-label="Recent emails" className="rounded-panel border border-line bg-surface">
        <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Recent emails</h2>
        <p className="m-0 border-b border-divider px-4 py-2 text-[12px] text-muted">
          The last 25 emails received at your address and what happened to each. Subjects and message text are never stored; sender addresses are removed after 30
          days. Every email is also in the audit trail.
        </p>
        {((messages ?? []) as Message[]).length === 0 ? (
          <p className="m-0 px-4 py-3 text-muted">No emails yet.</p>
        ) : (
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="text-left text-muted">
                <th scope="col" className="px-4 py-2 font-medium">Received</th>
                <th scope="col" className="px-4 py-2 font-medium">From</th>
                <th scope="col" className="px-4 py-2 font-medium">Outcome</th>
                <th scope="col" className="px-4 py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody>
              {((messages ?? []) as Message[]).map((m) => (
                <tr key={m.id} className="border-t border-divider align-top">
                  <td className="whitespace-nowrap px-4 py-2 tabular-nums">{formatDateTime(m.received_at)}</td>
                  <td className="break-words px-4 py-2">{m.from_address ?? <span className="text-muted">removed</span>}</td>
                  <td className="whitespace-nowrap px-4 py-2">
                    {STATUS_TEXT[m.status] ?? m.status}
                    {m.accepted_count > 0 ? ` (${m.accepted_count})` : ""}
                  </td>
                  <td className="px-4 py-2 text-ink-secondary">{m.reason ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
