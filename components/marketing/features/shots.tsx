import type { ReactElement } from "react";
import { AUDIT_TRAIL, EMAILED_INVOICE, FLAGGED_INVOICE } from "@/lib/marketing/fixtures";
import { AuditTrailPanel, ChecksPanel, ExtractedFieldsPanel, InvoiceDetailLayout, InvoiceHeaderBand } from "@/modules/ap/components/detail/InvoiceDetail";

/*
  The feature images on the landing page (docs/LANDING_PAGE_SPEC.md section 5): the app's own components with the
  sample organisation's fixture data, captured to public/marketing/features by tests/marketing/capture/features.capture.ts
  (npm run capture:marketing). Never rendered on the page itself: the page shows the captured images.
*/

export const SHOT_SIZES = {
  // Every image of one size has the same box, so the rows line up. On a desktop the app is magnified 1.167 times, so its
  // smallest text (12 px) shows at 14 px; on a phone it is shown at the size the app itself uses on a phone.
  desktop: { viewport: 1440, width: 560, height: 480, scale: 1.167, dpr: 2 },
  phone: { viewport: 390, width: 350, height: 420, scale: 1, dpr: 3 },
} as const;

const CHECKS_EMPTY = "No checks have run.";

export const SHOTS: { name: "arrival" | "checks" | "audit"; alt: string; content: ReactElement }[] = [
  {
    name: "arrival",
    alt: "Sample invoice CVE-77310 from Calder Valley Energy in Clearpost: arrived by email, with its fields read from the document.",
    content: (
      <InvoiceDetailLayout
        band={<InvoiceHeaderBand reference={EMAILED_INVOICE.reference} position={EMAILED_INVOICE.position} supplier={EMAILED_INVOICE.supplier} amount={EMAILED_INVOICE.amount} dueDate={EMAILED_INVOICE.dueDate} chips={[...EMAILED_INVOICE.chips]} arrival={EMAILED_INVOICE.arrival} plainLinks />}
        document={null}
      >
        <ExtractedFieldsPanel fields={[...EMAILED_INVOICE.fields]} />
      </InvoiceDetailLayout>
    ),
  },
  {
    name: "checks",
    alt: "The checks on sample invoice AFM-0198 in Clearpost: duplicate, supplier and totals passed; the bank details check failed because the bank details differ from the account on file for this supplier.",
    content: (
      <div className="px-4 py-6 sm:px-8">
        <ChecksPanel checks={[...FLAGGED_INVOICE.checks]} empty={CHECKS_EMPTY} />
      </div>
    ),
  },
  {
    name: "audit",
    alt: "The audit trail of sample invoice CVE-77310 in Clearpost, from arrival to approval and posting to Xero as a draft bill, with Download CSV and Print view buttons.",
    content: (
      <div className="px-4 py-6 sm:px-8">
        <AuditTrailPanel invoiceId={AUDIT_TRAIL.invoiceId} entries={[...AUDIT_TRAIL.entries]} />
      </div>
    ),
  },
];
