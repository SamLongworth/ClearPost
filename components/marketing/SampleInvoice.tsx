import { FLAGGED_INVOICE as inv } from "@/lib/marketing/fixtures";
import { ChecksPanel } from "@/modules/ap/components/detail/InvoiceDetail";
import { ProductFragment, SampleLabel } from "./fragments/ProductFragment";

// The checks list's smallest text (the result chips and reasons) is 12 px in the app; magnified so it reads at 16 px.
// The app has no view that shows the account on file beside the invoice's (stored accounts are keyed hashes), so the
// image is the flagged invoice's whole check list instead: every row complete, nothing cropped.
export const CHECKS_SCALE = Math.ceil((16 / 12) * 1000) / 1000;

/**
 * The flagged invoice AFM-0198's checks, exactly as the app shows them: the app's own component with fixture data,
 * rendered live (sharp at any size), static, whole, with its own 1 px border and nothing around it.
 */
export function SampleInvoice() {
  return (
    <figure className="mk-sample-figure" aria-labelledby="sample-caption">
      <SampleLabel />
      <ProductFragment views={[{ at: ["phone", "tablet", "desktop", "wide"], scale: CHECKS_SCALE, content: <ChecksPanel checks={[...inv.checks]} empty="" /> }]} />
      <figcaption id="sample-caption" className="mk-sample-caption">
        Sample invoice AFM-0198, held by the bank check.
      </figcaption>
    </figure>
  );
}
