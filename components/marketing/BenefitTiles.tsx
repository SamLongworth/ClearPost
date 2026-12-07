import { BANK_VERIFIED, POSTED, POSTED_AUDIT } from "@/lib/marketing/fixtures";
import { flagOn } from "@/lib/marketing/site";
import { ApprovalSummary, AuditTrailPanel, PostingPanel } from "@/modules/ap/components/detail/InvoiceDetail";
import { ProductFragment, SampleLabel, scaleFor, type FragmentView } from "./fragments/ProductFragment";

// Three benefit tiles under the hero (docs/LANDING_REDESIGN.md section 2). Each fragment is the app's own component
// with fixture data, in a fixed crop box that bleeds off the tile's bottom edge. The cut heights are measured so they fall between rows, with the key
// element at least 24 px clear of them; tests/marketing/benefits.spec.ts checks both.

// The smallest text in these crops is the app's 12 px (who did what, comments, Xero document id).
const SCALE = scaleFor(12);

type Crop = { width: number; height: number };
type Tile = { id: string; title: string; text: string; description: string; crops: Partial<Record<"wide" | "desktop" | "tablet" | "phone", Crop>>; content: React.ReactNode };

function views(t: Tile): FragmentView[] {
  return (["wide", "desktop", "tablet", "phone"] as const).flatMap((at) => {
    const c = t.crops[at];
    return c ? [{ at: [at], width: c.width, height: c.height, scale: SCALE, content: t.content }] : [];
  });
}

const fragmentColumn = (children: React.ReactNode) => <div className="flex flex-col gap-4">{children}</div>;

export function BenefitTiles() {
  const email = flagOn("MARKETING_LIVE_INTAKE");
  const tiles: Tile[] = [
    {
      id: "bank",
      title: "Catch wrong bank details before you pay",
      text: "When the account on an invoice is not the one on file, Clearpost holds it until someone confirms by phone.",
      description: "Sample: the approval record of invoice AFM-0198, showing the new bank details verified by phone by T. Hartley, and its audit trail.",
      crops: {
        wide: { width: 272, height: 321 },
        desktop: { width: 400, height: 322 },
        tablet: { width: 440, height: 322 },
        phone: { width: 242, height: 363 },
      },
      content: fragmentColumn(
        <>
          <ApprovalSummary approved={null} assignedTo={BANK_VERIFIED.assignedTo} verification={BANK_VERIFIED.verification} hold={null} />
          <AuditTrailPanel invoiceId={BANK_VERIFIED.invoiceId} entries={BANK_VERIFIED.audit} />
        </>,
      ),
    },
    {
      id: "record",
      title: "A complete record in one click",
      text: "Print or export the audit trail of any invoice: who did what, when, with every comment.",
      description: "Sample: the audit trail of invoice BP-20481, with its Download CSV and Print view buttons.",
      crops: {
        wide: { width: 272, height: 348 },
        desktop: { width: 400, height: 236 },
        tablet: { width: 440, height: 236 },
        // No phone crop: at a phone's width the trail's rows are too narrow for the app's three columns (the text
        // overlaps), and its first row sits too close under the buttons to keep them 24 px clear of a cut. The
        // tile is text only there.
      },
      content: <AuditTrailPanel invoiceId={POSTED_AUDIT.invoiceId} entries={POSTED_AUDIT.entries} />,
    },
    {
      id: "xero",
      title: email ? "From email to Xero, end to end" : "From upload to Xero, end to end",
      text: email
        ? "Forward supplier emails. Clearpost reads each invoice, runs the checks and, once a named person approves, creates a draft bill in Xero with the PDF attached."
        : "Upload a PDF or photo. Clearpost reads it, runs the checks and, once a named person approves, creates a draft bill in Xero with the PDF attached.",
      description: "Sample: invoice BP-20481 approved by R. Haynes and posted to Xero as a draft bill with the document attached, above its audit trail.",
      crops: {
        wide: { width: 272, height: 346 },
        desktop: { width: 400, height: 305 },
        tablet: { width: 440, height: 305 },
        phone: { width: 242, height: 346 },
      },
      content: fragmentColumn(
        <>
          <ApprovalSummary approved={POSTED.approved} assignedTo={null} verification={null} hold={null} />
          <PostingPanel {...POSTED.posting} />
          <AuditTrailPanel invoiceId={POSTED_AUDIT.invoiceId} entries={POSTED_AUDIT.entries.slice(0, 4)} />
        </>,
      ),
    },
  ];

  return (
    <section className="mk-benefits" aria-label="What Clearpost does for you">
      <div className="mk-container">
        <ul className="mk-benefit-grid">
          {tiles.map((t) => (
            <li key={t.id} className="mk-benefit" data-tile={t.id}>
              <div className="mk-benefit-text">
                <h2 className="mk-benefit-title">{t.title}</h2>
                <p className="mk-benefit-line">{t.text}</p>
                <p className="mk-visually-hidden">{t.description}</p>
              </div>
              <div className={`mk-benefit-shot${t.crops.phone ? "" : " mk-benefit-shot-no-phone"}`}>
                <SampleLabel />
                <ProductFragment views={views(t)} />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
