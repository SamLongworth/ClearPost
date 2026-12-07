import type { Metadata } from "next";
import { HoldingPage } from "@/components/marketing/HoldingPage";
import { MarketingFrame } from "@/components/marketing/MarketingFrame";
import { PrivacyPolicy } from "@/components/marketing/PrivacyPolicy";
import { ICONS, siteUrl } from "@/lib/marketing/metadata";
import { PRIVACY_DRAFT } from "@/lib/marketing/privacy";
import { indexable } from "@/lib/marketing/publish";
import { marketingPublished } from "@/lib/marketing/site";

export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(siteUrl()),
    icons: ICONS,
    manifest: "/brand/site.webmanifest",
    title: { absolute: "Privacy policy | Clearpost" },
    alternates: { canonical: "/privacy" },
    // Not indexed while it is a draft, nor on staging.
    robots: indexable() && !PRIVACY_DRAFT ? { index: true, follow: true } : { index: false, follow: false },
  };
}

export default function PrivacyPage() {
  if (!marketingPublished()) return <HoldingPage />;
  return (
    <MarketingFrame>
      <section className="mk-section">
        <div className="mk-container">
          <PrivacyPolicy />
        </div>
      </section>
    </MarketingFrame>
  );
}
