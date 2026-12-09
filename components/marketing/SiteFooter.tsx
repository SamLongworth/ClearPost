import Link from "next/link";
import { flagOn, PLACEHOLDERS as P } from "@/lib/marketing/site";

/** The only links on the site besides the logo: the privacy policy, then the company's details. */
export function SiteFooter() {
  const ico = flagOn("MARKETING_ICO_REGISTERED");
  return (
    <footer className="mk-footer">
      <div className="mk-container">
        <nav aria-label="Footer" className="mk-footer-links">
          <Link href="/privacy">Privacy policy</Link>
        </nav>
        <p className="mk-small">
          Clearpost is a trading name of {P.companyName}, registered in England and Wales, company number {P.companyNumber}. Registered office: {P.registeredOffice}. Contact: {P.contactEmail}.
          {ico ? ` ICO registration: ${P.icoNumber}.` : ""}
        </p>
        <p className="mk-small">Xero is a trademark of Xero Limited. Clearpost is not affiliated with or endorsed by Xero.</p>
      </div>
    </footer>
  );
}
