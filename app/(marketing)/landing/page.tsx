import type { Metadata } from "next";
import { ClosingCall, FeatureRows } from "@/components/marketing/features/FeatureRows";
import { HoldingPage } from "@/components/marketing/HoldingPage";
import { MarketingFrame } from "@/components/marketing/MarketingFrame";
import { ProofQuote } from "@/components/marketing/OptionalBlocks";
import { SecurityLine } from "@/components/marketing/SecurityLine";
import { SignupHero } from "@/components/marketing/SignupHero";
import { landingMetadata } from "@/lib/marketing/metadata";
import { marketingPublished } from "@/lib/marketing/site";

// Internal path: proxy.ts rewrites / to this page for signed-out visitors. Visitors only ever see /.
export function generateMetadata(): Metadata {
  return landingMetadata();
}

// docs/LANDING_PAGE_SPEC.md section 1: the headline, sub-headline, form and product image first, then the feature
// rows, the Xero line with a second button to the form, an optional client quote, one security line and the footer.
export default function LandingPage() {
  if (!marketingPublished()) return <HoldingPage />;
  return (
    <MarketingFrame>
      <SignupHero />
      <FeatureRows />
      <ClosingCall />
      <ProofQuote />
      <SecurityLine />
    </MarketingFrame>
  );
}
