import Link from "next/link";
import { PLACEHOLDERS as P } from "@/lib/marketing/site";
import { Wordmark } from "@/components/brand/Wordmark";

export function SiteFooter() {
  return (
    <footer className="mk-footer">
      <div className="mk-container">
        <div className="mk-footer-top">
          <Wordmark height={22} />
          <nav aria-label="Footer" className="mk-footer-links">
            <Link href="/privacy">Privacy policy</Link>
            <a href={`mailto:${P.contactEmail}`}>Contact</a>
            <Link href="/login">Log in</Link>
          </nav>
        </div>
        <p className="mk-small">
          Clearpost is a trading name of {P.companyName}, registered in England and Wales, company number {P.companyNumber}. Registered office: {P.registeredOffice}. ICO registration: {P.icoNumber}.
        </p>
        <p className="mk-small">Xero is a trademark of Xero Limited. Clearpost is not affiliated with or endorsed by Xero.</p>
      </div>
    </footer>
  );
}
