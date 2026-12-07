import { BANK_HELD, CLEAN_CHECKS, EMAILED_FIELDS, FLAGGED_INVOICE, PORTAL_REQUEST, POSTED, POSTED_AUDIT } from "@/lib/marketing/fixtures";
import { flagOn } from "@/lib/marketing/site";
import { ApprovalSummary, AuditTrailPanel, ChecksPanel, ExtractedFieldsPanel, InvoiceBanner, PostingPanel } from "@/modules/ap/components/detail/InvoiceDetail";
import { QueueSearchForm } from "@/modules/ap/components/QueueSearchForm";
import { PortalDetails, PortalHeaderBand, PortalNote } from "@/modules/portal/components/PortalInvoice";
import { requestState } from "@/modules/portal/view";
import { CompactAuditTrail } from "./fragments/CompactAuditTrail";
import { ProductFragment, SampleLabel, scaleFor, type Breakpoint, type FragmentView } from "./fragments/ProductFragment";

// The features grid (docs/LANDING_REDESIGN.md section 2): seven tiles of varied sizes, each with a headline, a line
// and the app's own component with sample data, in a fixed crop box that bleeds off the tile's bottom edge. Cut
// heights are measured per width so they fall in whitespace, with the key element 24 px clear
// (tests/marketing/bento.spec.ts). Tile 5 shows only when MARKETING_LIVE_INTAKE is on; tiles 6 and 7 widen to fill
// the row when it is off.

const SCALE = scaleFor(12); // the app's smallest text in these crops is 12 px
const EMPTY_CHECKS = "No checks have run.";

/** Layout width (CSS px, before scaling) of a tile's fragment, by window width and tile span. Each fits the narrowest window of its range, with 2 px to spare so rounding never makes it overhang its box. */
const WIDTH: Record<Breakpoint, Record<"7" | "6" | "5" | "4" | "full" | "half", number>> = {
  wide: { "7": 536, "6": 449, "5": 361, "4": 274, full: 0, half: 0 },
  desktop: { "7": 408, "6": 339, "5": 269, "4": 201, full: 0, half: 0 },
  tablet: { "7": 0, "6": 0, "5": 0, "4": 0, full: 438, half: 238 },
  phone: { "7": 0, "6": 0, "5": 0, "4": 0, full: 240, half: 240 },
};

type Span = "7" | "6" | "5" | "4";
type Heights = Partial<Record<Breakpoint, number>>; // a missing breakpoint: text only there
type Tile = {
  id: string;
  span: Span;
  tabletFull: boolean;
  large: boolean;
  title: string;
  text: string;
  description: string;
  heights: Heights;
  /** For a fragment whose smallest text is larger than 12 px, a smaller scale and so a wider layout. */
  scale?: number;
  content: React.ReactNode;
  /** A different composition for phones, where the app's own one does not fit. */
  phoneContent?: React.ReactNode;
};

function views(t: Tile): FragmentView[] {
  return (["wide", "desktop", "tablet", "phone"] as const).flatMap((at) => {
    const height = t.heights[at];
    if (height === undefined) return [];
    const scale = t.scale ?? SCALE;
    // The widths are for SCALE; a smaller scale fits proportionally more layout into the same box.
    const base = at === "tablet" ? WIDTH.tablet[t.tabletFull ? "full" : "half"] : at === "phone" ? WIDTH.phone.full : WIDTH[at][t.span];
    const width = Math.floor((base * SCALE) / scale);
    return [{ at: [at], width, height, scale, content: at === "phone" && t.phoneContent ? t.phoneContent : t.content }];
  });
}

const column = (children: React.ReactNode) => <div className="flex flex-col gap-4">{children}</div>;

export function bentoTiles(email: boolean): Tile[] {
  const small: Span = email ? "4" : "6";
  const tiles: Tile[] = [
    {
      id: "audit",
      span: "7",
      tabletFull: true,
      large: true,
      title: "Printable audit trail",
      text: "Print or export the full history of any invoice: who did what, when, with every comment.",
      description: "Sample: the audit trail of invoice BP-20481, with its Download CSV and Print view buttons.",
      heights: { wide: 236, desktop: 236, tablet: 236, phone: 276 },
      content: <AuditTrailPanel invoiceId={POSTED_AUDIT.invoiceId} entries={POSTED_AUDIT.entries} />,
      // On a phone the app's three-column rows overlap, so the same entries are shown stacked under the buttons
      // (CompactAuditTrail: the app's styles, not its layout).
      phoneContent: <CompactAuditTrail invoiceId={POSTED_AUDIT.invoiceId} entries={POSTED_AUDIT.entries} />,
    },
    {
      id: "bank",
      span: "5",
      tabletFull: false,
      large: true,
      title: "Bank detail change flag",
      text: "Changed bank details are flagged and held until someone confirms by phone.",
      description: "Sample: invoice AFM-0198 flagged because its bank details differ, and put on hold until the supplier confirms by phone.",
      heights: { wide: 251, desktop: 318, tablet: 360, phone: 360 },
      content: column(
        <>
          <InvoiceBanner status="flagged" label={FLAGGED_INVOICE.label} error={FLAGGED_INVOICE.error} postingFailure={null} />
          <ApprovalSummary approved={null} assignedTo={BANK_HELD.assignedTo} verification={null} hold={BANK_HELD.hold} />
        </>,
      ),
    },
    {
      id: "checks",
      span: "5",
      tabletFull: false,
      large: true,
      title: "Five checks on every invoice",
      text: "Duplicates, supplier match, totals, bank details, and date, VAT rate and currency, with the reason for any that fail.",
      description: "Sample: the five checks on invoice BP-20481, all passed.",
      heights: { wide: 321, desktop: 357, tablet: 393, phone: 393 },
      content: <ChecksPanel checks={CLEAN_CHECKS} empty={EMPTY_CHECKS} />,
    },
    {
      id: "approvers",
      span: "7",
      tabletFull: true,
      large: true,
      title: "Named approvers and department approvals",
      text: "Nothing posts until a named person approves. Budget holders approve from a simple portal.",
      description: "Sample: invoice MO-5521 in the approver portal, sent to a budget holder in Marketing with a note.",
      heights: { wide: 411, desktop: 509, tablet: 442, phone: 628 },
      content: (
        <>
          <PortalHeaderBand plainLinks invoice={PORTAL_REQUEST.invoice} request={PORTAL_REQUEST.request} state={requestState(PORTAL_REQUEST.request.state, null)} />
          <div className="flex flex-col gap-4 px-4 py-6 sm:px-8">
            <PortalNote request={PORTAL_REQUEST.request} />
            <PortalDetails invoice={PORTAL_REQUEST.invoice} />
          </div>
        </>
      ),
    },
    {
      id: "email",
      span: "4",
      tabletFull: false,
      large: false,
      title: "Email in",
      text: "Forward supplier emails or upload files. Clearpost reads the supplier, dates, lines and totals.",
      description: "Sample: the fields read from invoice TS-90214 from Tideway Software Ltd.",
      heights: { wide: 235, desktop: 363, tablet: 256, phone: 256 },
      content: <ExtractedFieldsPanel fields={EMAILED_FIELDS} />,
    },
    {
      id: "xero",
      span: small,
      tabletFull: !email,
      large: false,
      title: "Post to Xero",
      text: "Creates a draft bill in Xero with the PDF attached, from the same screen.",
      description: "Sample: invoice BP-20481 posted to Xero as a draft bill with the document attached.",
      // Narrower (4 columns) when tile 5 is on, so its text wraps further.
      heights: email ? { wide: 180, desktop: 243, tablet: 180, phone: 180 } : { wide: 138, desktop: 180, tablet: 180, phone: 180 },
      content: <PostingPanel {...POSTED.posting} />,
    },
    {
      id: "search",
      span: small,
      // Always a full row on a tablet: the search form is too wide for half of one at 14 px.
      tabletFull: true,
      large: false,
      title: "Search every invoice",
      text: "Type a supplier or invoice number and see every invoice, any status, any date.",
      description: "Sample: the review queue's search box, for a supplier's name or an invoice number.",
      // No query typed: with one, the form adds a 12 px Clear search link and can no longer fit a phone at 14 px.
      // Its smallest text is then the app's 13 px, so it scales by 14/13.
      scale: scaleFor(13),
      // Text only on a phone, and from 1024 to 1279 px when tile 5 is on: the form needs about 308 px of layout at
      // 14 px, more than those boxes hold, and the only clean cut (the 8 px gap beside the input) is too close to it.
      heights: email ? { wide: 78, tablet: 78 } : { wide: 78, desktop: 78, tablet: 78 },
      content: (
        <div className="bg-surface p-4">
          <QueueSearchForm plainLinks query={null} />
        </div>
      ),
    },
  ];
  return email ? tiles : tiles.filter((t) => t.id !== "email");
}

const MORE = ["Two-step verification for every user", "Uploaders can't approve their own invoices", "Duplicate detection", "PDFs and photos (PNG or JPEG) accepted"];

export function BentoGrid() {
  const tiles = bentoTiles(flagOn("MARKETING_LIVE_INTAKE"));
  return (
    <section id="features" className="mk-section mk-bento" aria-labelledby="features-title">
      <div className="mk-container">
        <h2 id="features-title">Everything between the inbox and Xero.</h2>
        <ul className="mk-bento-grid">
          {tiles.map((t) => {
            const v = views(t);
            const missing = (["wide", "desktop", "tablet", "phone"] as const).filter((b) => !v.some((x) => x.at.includes(b)));
            return (
              <li
                key={t.id}
                data-tile={t.id}
                className={`mk-bento-tile mk-span-${t.span}${t.tabletFull ? " mk-tablet-full" : ""}${t.large ? " mk-bento-large" : ""}`}
              >
                <div className="mk-bento-text">
                  <h3 className="mk-bento-title">{t.title}</h3>
                  <p className="mk-bento-line">{t.text}</p>
                  <p className="mk-visually-hidden">{t.description}</p>
                </div>
                <div className={`mk-bento-shot${missing.map((b) => ` mk-no-shot-${b}`).join("")}`}>
                  <SampleLabel />
                  <ProductFragment views={v} />
                </div>
              </li>
            );
          })}
        </ul>
        <ul className="mk-bento-more" aria-label="Also">
          {MORE.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
