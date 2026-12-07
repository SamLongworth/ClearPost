import { draftNotes, isStaging } from "@/lib/marketing/publish";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

/** Skip link, header, main landmark and footer, shared by the landing page and the legal pages. */
export function MarketingFrame({ children }: { children: React.ReactNode }) {
  // On staging, say plainly that this is draft content, and what is still to do before production.
  const notes = isStaging() ? draftNotes() : null;
  return (
    <>
      {notes && (
        <p className="mk-draft-notice" role="note" aria-label="Staging">
          <strong>Staging, draft content.</strong> Not for publication{notes.length ? `: ${notes.join("; ")}.` : "."}
        </p>
      )}
      <a href="#main" className="mk-skip">
        Skip to content
      </a>
      <SiteHeader />
      <main id="main">{children}</main>
      <SiteFooter />
    </>
  );
}
