import { FLAGGED_INVOICE as inv } from "@/lib/marketing/fixtures";
import { ChecksPanel, InvoiceBanner, InvoiceDetailLayout } from "@/modules/ap/components/detail/InvoiceDetail";
import { ProductFragment, SampleLabel, scaleFor } from "./fragments/ProductFragment";

// The app's smallest text in this crop is 12 px (status chips, check reasons), so it is magnified to 14 px or more.
const SCALE = scaleFor(12);
const CHECKS_EMPTY = "No checks have run.";

const banner = <InvoiceBanner status={inv.status} label={inv.label} error={inv.error} postingFailure={null} />;
const crop = (
  <InvoiceDetailLayout band={null} document={null}>
    {banner}
    <ChecksPanel checks={[...inv.checks]} empty={CHECKS_EMPTY} />
  </InvoiceDetailLayout>
);

/**
 * The flagged invoice AFM-0198 as the app itself shows it: the banner and the five checks, rendered from the app's
 * own components with fixture data, static. Every crop ends just below the failed check's title (its description
 * repeats the banner's sentence, so it is cut rather than shown twice). Cuts were measured, so they fall between rows.
 *  - phone (under 640 px): the app's phone layout, 243 px wide, magnified 1.167 times.
 *  - 640 to 1279 px: 435 px wide, magnified 1.167 times (the box beside the form from 1024 px is 510 px or more).
 *  - 1280 px and up: the same layout magnified 1.4 times, so the text reads at 16.8 px.
 */
export function SampleInvoice() {
  return (
    <figure className="mk-sample-figure" aria-labelledby="sample-caption">
      <SampleLabel />
      <div className="mk-sample-panel">
        <ProductFragment
          views={[
            { at: ["phone"], width: 243, height: 550, scale: SCALE, centre: true, content: crop },
            { at: ["tablet", "desktop"], width: 435, height: 405, scale: SCALE, centre: true, content: crop },
            { at: ["wide"], width: 435, height: Math.round((405 / SCALE) * 1.4), scale: 1.4, centre: true, content: crop },
          ]}
        />
      </div>
      <figcaption id="sample-caption" className="mk-sample-caption">
        Sample invoice AFM-0198 from Ashgrove Facilities Management, held because the bank details on it differ from the account on file.
      </figcaption>
    </figure>
  );
}
