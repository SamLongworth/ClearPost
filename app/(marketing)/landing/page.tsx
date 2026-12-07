import type { Metadata } from "next";
import { BentoGrid } from "@/components/marketing/BentoGrid";
import { BenefitTiles } from "@/components/marketing/BenefitTiles";
import { ChecksSection } from "@/components/marketing/ChecksSection";
import { DoesDoesnt } from "@/components/marketing/DoesDoesnt";
import { FeatureCards } from "@/components/marketing/FeatureCards";
import { Hero } from "@/components/marketing/Hero";
import { HoldingPage } from "@/components/marketing/HoldingPage";
import { HowItWorks } from "@/components/marketing/HowItWorks";
import { MarketingFrame } from "@/components/marketing/MarketingFrame";
import { SeeIt } from "@/components/marketing/SeeIt";
import { TickerSection } from "@/components/marketing/TickerSection";
import { Trust } from "@/components/marketing/Trust";
import { WalkthroughSection } from "@/components/marketing/WalkthroughSection";
import { landingMetadata } from "@/lib/marketing/metadata";
import { marketingPublished } from "@/lib/marketing/site";

// Internal path: proxy.ts rewrites / to this page for signed-out visitors. Visitors only ever see /.
export function generateMetadata(): Metadata {
  return landingMetadata();
}

export default function LandingPage() {
  if (!marketingPublished()) return <HoldingPage />;
  return (
    <MarketingFrame>
      <Hero />
      <BenefitTiles />
      <TickerSection />
      <BentoGrid />
      <SeeIt />
      <HowItWorks />
      <ChecksSection />
      <FeatureCards />
      <DoesDoesnt />
      <Trust />
      <WalkthroughSection />
    </MarketingFrame>
  );
}
