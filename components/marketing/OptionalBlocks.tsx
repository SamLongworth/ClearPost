import { GUARANTEE_TEXT, guaranteeShown, PROOF_QUOTE, proofQuoteShown } from "@/lib/marketing/site";

/**
 * A first client's quote. Renders nothing unless MARKETING_PROOF_QUOTE_ENABLED is "true" and the owner has filled in
 * PROOF_QUOTE (lib/marketing/site.ts) with the client's consent. Never written by us.
 */
export function ProofQuote() {
  if (!proofQuoteShown()) return null;
  return (
    <section className="mk-proof" aria-label="From a client">
      <div className="mk-container">
        <figure>
          <blockquote>
            <p>{PROOF_QUOTE.text}</p>
          </blockquote>
          <figcaption>
            {PROOF_QUOTE.name}, {PROOF_QUOTE.role}, {PROOF_QUOTE.company}
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

/** The guarantee line. Renders nothing unless MARKETING_GUARANTEE_ENABLED is "true" and GUARANTEE_TEXT is written. */
export function GuaranteeLine() {
  if (!guaranteeShown()) return null;
  return <p className="mk-guarantee">{GUARANTEE_TEXT}</p>;
}
