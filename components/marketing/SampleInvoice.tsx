import { FLAGGED_INVOICE as inv } from "@/lib/marketing/fixtures";
import { InvoiceBanner } from "@/modules/ap/components/detail/InvoiceDetail";
import { ProductFragment, SampleLabel } from "./fragments/ProductFragment";

// The app's banner text is 13 px; magnified so it reads at 16 px. The app has no view that shows the account on file
// beside the invoice's (stored accounts are keyed hashes), so the banner is the one element shown.
export const BANNER_SCALE = Math.ceil((16 / 13) * 1000) / 1000;

/**
 * The flagged invoice AFM-0198's banner, exactly as the app shows it: the app's own component with fixture data,
 * rendered live (sharp at any size), static, whole, with its own 1 px border and nothing around it.
 */
export function SampleInvoice() {
  return (
    <figure className="mk-sample-figure" aria-labelledby="sample-caption">
      <SampleLabel />
      <ProductFragment
        views={[
          {
            at: ["phone", "tablet", "desktop", "wide"],
            scale: BANNER_SCALE,
            content: <InvoiceBanner status={inv.status} label={inv.label} error={inv.error} postingFailure={null} />,
          },
        ]}
      />
      <figcaption id="sample-caption" className="mk-sample-caption">
        Sample invoice AFM-0198, held by the bank check.
      </figcaption>
    </figure>
  );
}
