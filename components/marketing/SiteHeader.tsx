import Link from "next/link";
import { Wordmark } from "@/components/brand/Wordmark";

/** The logo, and nothing else: no navigation, no buttons. It links to the top of the site. */
export function SiteHeader() {
  return (
    <header className="mk-header">
      <div className="mk-container mk-header-row">
        <Link href="/" className="mk-wordmark-link" aria-label="Clearpost, back to the top">
          <Wordmark height={32} />
        </Link>
      </div>
    </header>
  );
}
