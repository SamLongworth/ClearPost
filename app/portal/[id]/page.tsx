import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { formatDate, formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getPortalContext } from "@/lib/tenancy/portalContext";
import { DecisionForm } from "@/modules/portal/components/DecisionForm";
import { CHECK_NAMES, CHECK_RESULTS, money, requestState, type PortalInvoice } from "@/modules/portal/view";

export const metadata: Metadata = { title: "Invoice" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One page for every request that is not the signed-in budget holder's: it says nothing about why. */
function NotAvailable() {
  return (
    <section aria-label="Not available" className="mx-auto my-5 flex max-w-[760px] flex-col gap-2 rounded-panel border border-line bg-surface p-4 max-sm:mx-4">
      <h1 className="m-0 text-[18px] font-semibold">This request is not available</h1>
      <p className="m-0 text-muted">It may have been sent to someone else, or you may no longer approve invoices for this organisation.</p>
      <div>
        <ButtonLink href="/portal">Your approval requests</ButtonLink>
      </div>
    </section>
  );
}

/**
 * One invoice sent to the signed-in budget holder, from portal_invoice() only: supplier, number, dates,
 * amounts, lines, the document and each check's result. Opening this page never decides anything: the
 * decision is the form's buttons (a POST), checked again by the database.
 */
export default async function PortalInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await getPortalContext();
  const { id } = await params;
  if (!UUID.test(id)) return <NotAvailable />;
  const { data, error } = await (await createClient()).rpc("portal_invoice", { p_request: id });
  if (error || !data) return <NotAvailable />;
  const { request: r, invoice: inv, lines } = data as PortalInvoice;
  const state = requestState(r.state, r.blocker);
  const cur = inv.currency;

  return (
    <>
      {/* The black header band, as in the app: the four facts that matter, and nothing an approver does not need. */}
      <section aria-label="Invoice" className="bg-frame text-on-frame">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-3 px-4 pb-6 pt-4 sm:px-8">
          <Link href="/portal" className="self-start text-[12px] font-medium text-on-frame-muted no-underline hover:text-on-frame hover:underline">
            &#8249; Your approval requests
          </Link>
          <dl className="m-0 flex flex-wrap items-end gap-x-10 gap-y-4">
            <div className="flex min-w-0 flex-col gap-1">
              <dt className="text-[12px] text-on-frame-muted">Supplier</dt>
              <dd className="m-0">
                <h1 className="m-0 min-w-0 break-words text-[24px] font-semibold leading-tight tracking-[-0.015em]">{inv.supplier ?? "Supplier not read"}</h1>
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-[12px] text-on-frame-muted">Amount</dt>
              <dd className="m-0 text-[24px] font-semibold leading-tight tracking-[-0.015em] tabular-nums">{money(inv.gross, cur)}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-[12px] text-on-frame-muted">Due</dt>
              <dd className="m-0 text-[15px] font-medium leading-tight tabular-nums">{inv.dueDate ? formatDate(inv.dueDate) : "Not shown"}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-[12px] text-on-frame-muted">Status</dt>
              <dd className="m-0">
                <Chip tone={state.tone}>{state.label}</Chip>
              </dd>
            </div>
          </dl>
          <p className="m-0 text-[12px] text-on-frame-muted">
            {inv.docType === "credit_note" ? "Credit note" : "Invoice"} <span className="font-mono text-on-frame">{inv.invoiceNumber ?? "without a number"}</span>, sent to you for{" "}
            {r.department} by {r.requestedBy ?? "the accounts team"} on {formatDate(r.requestedAt)}
          </p>
        </div>
      </section>

      <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 py-6 sm:px-8 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {r.note && (
            <section aria-label="Note from the accounts team" className="rounded-panel border border-line bg-surface px-4 py-3">
              <div className="text-[12px] font-semibold text-muted">Note from {r.requestedBy ?? "the accounts team"}</div>
              <p className="m-0 mt-1 whitespace-pre-wrap break-words">{r.note}</p>
            </section>
          )}

          <section aria-label="Details" className="rounded-panel border border-line bg-surface">
            <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Details</h2>
            <dl className="m-0 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4">
              {[
                ["Invoice date", inv.invoiceDate ? formatDate(inv.invoiceDate) : "Not shown"],
                ["Due date", inv.dueDate ? formatDate(inv.dueDate) : "Not shown"],
                ["Net", money(inv.net, cur)],
                ["VAT", money(inv.vat, cur)],
                ["Total", money(inv.gross, cur)],
              ].map(([k, v]) => (
                <div key={k} className="col-span-2 grid grid-cols-subgrid border-t border-divider px-4 py-2 first:border-t-0">
                  <dt className="text-muted">{k}</dt>
                  <dd className={`m-0 text-right tabular-nums ${k === "Total" ? "font-semibold" : "font-medium"}`}>{v}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section aria-label="Lines" className="rounded-panel border border-line bg-surface">
            <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Lines</h2>
            {lines.length === 0 ? (
              <p className="m-0 px-4 py-3 text-muted">No lines were read from this invoice.</p>
            ) : (
              <ul className="m-0 list-none p-0">
                {lines.map((l) => (
                  <li key={l.lineNo} className="flex flex-col gap-0.5 border-t border-divider px-4 py-2 first:border-t-0">
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0 break-words">{l.description ?? `Line ${l.lineNo}`}</span>
                      <span className="whitespace-nowrap font-medium tabular-nums">{money(l.net, cur)}</span>
                    </span>
                    <span className="text-[12px] tabular-nums text-muted">
                      {l.quantity !== null && l.unitAmount !== null ? `${Number(l.quantity)} × ${money(l.unitAmount, cur)} · ` : ""}VAT {money(l.vat, cur)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Checks" className="rounded-panel border border-line bg-surface">
            <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Checks</h2>
            {inv.checks.length === 0 ? (
              <p className="m-0 px-4 py-3 text-muted">No checks have run.</p>
            ) : (
              <ul className="m-0 list-none p-0">
                {inv.checks.map((c) => {
                  const res = CHECK_RESULTS[c.result] ?? CHECK_RESULTS.na;
                  return (
                    <li key={c.check} className="flex items-center justify-between gap-3 border-t border-divider px-4 py-2.5 first:border-t-0">
                      <span className="font-medium">{CHECK_NAMES[c.check] ?? c.check}</span>
                      <Chip tone={res.tone}>{res.label}</Chip>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-label="Your decision" className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-4">
            <h2 className="m-0 text-[13px] font-semibold">Your decision</h2>
            {r.state === "pending" && !r.blocker && <DecisionForm requestId={r.id} />}
            {r.state === "pending" && r.blocker && (
              <p role="status" className="m-0 text-review-fg">
                {r.blocker}
              </p>
            )}
            {(r.state === "approved" || r.state === "rejected") && (
              <div role="status" className="flex flex-col gap-1">
                <p className={`m-0 font-medium ${r.state === "approved" ? "text-ready-fg" : "text-flagged-fg"}`}>
                  You {r.state} this {r.decidedAt ? `on ${formatDateTime(r.decidedAt)}` : ""}.
                </p>
                {r.decisionComment && <p className="m-0 whitespace-pre-wrap break-words text-ink-secondary">Your comment: {r.decisionComment}</p>}
              </div>
            )}
            {r.state === "cancelled" && (
              <div role="status" className="flex flex-col gap-1">
                <p className="m-0 font-medium">This request was cancelled{r.decidedAt ? ` on ${formatDateTime(r.decidedAt)}` : ""}, so there is nothing for you to do.</p>
                {r.decisionComment && <p className="m-0 whitespace-pre-wrap break-words text-ink-secondary">Reason: {r.decisionComment}</p>}
              </div>
            )}
          </section>
        </div>

        {/* The document beside the details on a desktop; phones open it instead. */}
        <section aria-label="Document" className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-4 lg:sticky lg:top-4 lg:w-[520px] lg:shrink-0">
          <h2 className="m-0 text-[13px] font-semibold">Document</h2>
          {inv.hasDocument ? (
            <>
              <div>
                <ButtonLink href={`/api/portal/${r.id}/document`} target="_blank" rel="noopener">
                  Open the document
                </ButtonLink>
              </div>
              <div className="hidden justify-center rounded-panel border border-line bg-preview-bg p-3 sm:flex">
                {/* #toolbar=0 hides the browser's own PDF toolbar where it supports it (Chrome, Edge). */}
                <iframe src={`/api/portal/${r.id}/document#toolbar=0&navpanes=0&view=FitH`} title="Invoice document" className="h-[720px] w-full border border-preview-line bg-surface lg:h-[calc(100vh-14rem)]" />
              </div>
            </>
          ) : (
            <p className="m-0 text-muted">No document is stored for this invoice.</p>
          )}
        </section>
      </div>
    </>
  );
}
