import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

/** Skip link, header, main landmark and footer, shared by the landing page and the legal pages. */
export function MarketingFrame({ children }: { children: React.ReactNode }) {
  return (
    <>
      <a href="#main" className="mk-skip">
        Skip to content
      </a>
      <SiteHeader />
      <main id="main">{children}</main>
      <SiteFooter />
    </>
  );
}
