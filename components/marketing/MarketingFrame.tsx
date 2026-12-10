import { draftNotes, isStaging } from "@/lib/marketing/publish";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

/** The header (logo only), the main landmark and the footer, shared by the landing page and the legal pages. */
export function MarketingFrame({ children }: { children: React.ReactNode }) {
  // On staging, say plainly that this is draft content, and what is still to do before production.
  const notes = isStaging() ? draftNotes() : null;
  return (
    <>
      {notes && (
        <p className="mk-draft-notice" role="note" aria-label="Staging">
          <strong>Staging, draft content, unreleased claims.</strong> Not for publication{notes.length ? `: ${notes.join("; ")}.` : "."}
        </p>
      )}
      <SiteHeader />
      <main id="main">{children}</main>
      <SiteFooter />
    </>
  );
}
