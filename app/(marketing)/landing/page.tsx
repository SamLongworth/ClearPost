import type { Metadata } from "next";
import { BentoGrid } from "@/components/marketing/BentoGrid";
import { BenefitTiles } from "@/components/marketing/BenefitTiles";
import { Hero } from "@/components/marketing/Hero";
import { HoldingPage } from "@/components/marketing/HoldingPage";
import { HowItWorks } from "@/components/marketing/HowItWorks";
import { MarketingFrame } from "@/components/marketing/MarketingFrame";
import { Security } from "@/components/marketing/Security";
import { TickerSection } from "@/components/marketing/TickerSection";
import { WalkthroughSection } from "@/components/marketing/WalkthroughSection";
import { landingMetadata } from "@/lib/marketing/metadata";
import { marketingPublished } from "@/lib/marketing/site";

// Internal path: proxy.ts rewrites / to this page for signed-out visitors. Visitors only ever see /.
export function generateMetadata(): Metadata {
  return landingMetadata();
}

// Page order (docs/LANDING_REDESIGN.md section 2): hero, benefit tiles, ticker, features grid, how it works,
// security, the walkthrough form; the header and footer come from MarketingFrame.
export default function LandingPage() {
  if (!marketingPublished()) return <HoldingPage />;
  return (
    <MarketingFrame>
      <Hero />
      <BenefitTiles />
      <TickerSection />
      <BentoGrid />
      <HowItWorks />
      <Security />
      <WalkthroughSection />
    </MarketingFrame>
  );
}
