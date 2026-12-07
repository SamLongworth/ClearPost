import { FLAGGED_INVOICE as inv } from "@/lib/marketing/fixtures";
import { ChecksPanel, DocumentPane, FieldsAndChecks, InvoiceBanner, InvoiceDetailLayout, InvoiceHeaderBand } from "@/modules/ap/components/detail/InvoiceDetail";
import { ProductFragment, SampleLabel, scaleFor } from "./ProductFragment";
import { SampleDocument } from "./SampleDocument";

// The app's smallest text in these crops is 12 px (labels in the header band, status chips, check reasons).
const SCALE = scaleFor(12);
const CHECKS_EMPTY = "No checks have run.";

const band = (
  <InvoiceHeaderBand plainLinks reference={inv.reference} position={inv.position} supplier={inv.supplier} amount={inv.amount} dueDate={inv.dueDate} chips={[...inv.chips]} />
);
const banner = <InvoiceBanner status={inv.status} label={inv.label} error={inv.error} postingFailure={null} />;
const document = (
  <DocumentPane fileUrl={null} title={`Invoice document ${inv.reference}`}>
    <SampleDocument doc={inv.document} />
  </DocumentPane>
);

/**
 * Under the hero: the flagged invoice AFM-0198 as the app shows it. From 1280 px, the whole screen: the header band,
 * the banner, the extracted fields and checks, and the document beside them, cut by the panel's bottom edge.
 * From 1024 px the app stacks fields and checks, so the crop keeps the banner and checks beside the document (the
 * header band would put the status chip past the crop's edge, so it is left out there).
 * Below that the app puts the document underneath, so the crop is the banner and the checks, shown whole.
 */
export function HeroVisual() {
  return (
    <figure className="mk-hero-visual" aria-labelledby="hero-visual-caption">
      <div className="mk-hero-panel">
        <SampleLabel />
        <div className="mk-hero-frame">
          <ProductFragment
            views={[
              {
                at: ["wide"],
                width: 1200,
                // Cut between rows: just below the failed bank check and the last extracted field (measured).
                height: 693,
                scale: SCALE,
                content: (
                  <InvoiceDetailLayout band={band} document={document}>
                    {banner}
                    <FieldsAndChecks fields={[...inv.fields]} checks={[...inv.checks]} checksEmpty={CHECKS_EMPTY} />
                  </InvoiceDetailLayout>
                ),
              },
              {
                at: ["desktop"],
                width: 1000,
                // Cut just below the failed bank check (measured).
                height: 487,
                scale: SCALE,
                content: (
                  <InvoiceDetailLayout band={null} document={document}>
                    {banner}
                    <ChecksPanel checks={[...inv.checks]} empty={CHECKS_EMPTY} />
                  </InvoiceDetailLayout>
                ),
              },
              {
                at: ["tablet", "phone"],
                scale: SCALE,
                content: (
                  <InvoiceDetailLayout band={null} document={null}>
                    {banner}
                    <ChecksPanel checks={[...inv.checks]} empty={CHECKS_EMPTY} />
                  </InvoiceDetailLayout>
                ),
              },
            ]}
          />
        </div>
      </div>
      <figcaption id="hero-visual-caption" className="mk-hero-caption">
        Sample invoice AFM-0198 from Ashgrove Facilities Management, held because the bank details on it differ from the account on file.
      </figcaption>
    </figure>
  );
}
