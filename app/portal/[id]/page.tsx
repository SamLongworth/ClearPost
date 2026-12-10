import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/Button";
import { createClient } from "@/lib/supabase/server";
import { getPortalContext } from "@/lib/tenancy/portalContext";
import { DecisionForm } from "@/modules/portal/components/DecisionForm";
import { PortalChecks, PortalDecision, PortalDetails, PortalDocument, PortalHeaderBand, PortalInvoiceLayout, PortalLines, PortalNote } from "@/modules/portal/components/PortalInvoice";
import { requestState, type PortalInvoice } from "@/modules/portal/view";

// Its server actions start a worker afterwards; see lib/jobs/durations.ts, ACTION_MAX_DURATION_S.
export const maxDuration = 300;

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

  return (
    <PortalInvoiceLayout
      band={<PortalHeaderBand invoice={inv} request={r} state={state} />}
      document={<PortalDocument requestId={r.id} hasDocument={inv.hasDocument} />}
    >
      <PortalNote request={r} />
      <PortalDetails invoice={inv} />
      <PortalLines lines={lines} currency={inv.currency} />
      <PortalChecks checks={inv.checks} />
      <PortalDecision request={r} form={<DecisionForm requestId={r.id} />} />
    </PortalInvoiceLayout>
  );
}
