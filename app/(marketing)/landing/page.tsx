import type { Metadata } from "next";
import { HoldingPage } from "@/components/marketing/HoldingPage";
import { HowItWorks } from "@/components/marketing/HowItWorks";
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

// A sign-up page with one job (docs/LANDING_PAGE_SPEC.md section 1): the headline, sub-headline and form first, then
// the bullets and the product image, how it works, an optional client quote, one security line and the footer.
export default function LandingPage() {
  if (!marketingPublished()) return <HoldingPage />;
  return (
    <MarketingFrame>
      <SignupHero />
      <HowItWorks />
      <ProofQuote />
      <SecurityLine />
    </MarketingFrame>
  );
}
