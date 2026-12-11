import Link from "next/link";

/**
 * The logo, and nothing else: no navigation, no buttons. It links to the top of the site. For now a placeholder text
 * wordmark, "Clearpost" in Inter 600; the final logo replaces it.
 */
export function SiteHeader() {
  return (
    <header className="mk-header">
      <div className="mk-container mk-header-row">
        <Link href="/" className="mk-wordmark-link" aria-label="Clearpost, back to the top">
          <span className="mk-wordmark" aria-hidden="true">
            Clearpost
          </span>
        </Link>
      </div>
    </header>
  );
}
