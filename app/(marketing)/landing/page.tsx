import type { Metadata } from "next";
import { DoesDoesnt } from "@/components/marketing/DoesDoesnt";
import { Hero } from "@/components/marketing/Hero";
import { HoldingPage } from "@/components/marketing/HoldingPage";
import { HowItWorks } from "@/components/marketing/HowItWorks";
import { MarketingFrame } from "@/components/marketing/MarketingFrame";
import { Trust } from "@/components/marketing/Trust";
import { marketingPublished, SITE_DESCRIPTION, SITE_TITLE } from "@/lib/marketing/site";

// Internal path: proxy.ts rewrites / to this page for signed-out visitors. Visitors only ever see /.
export function generateMetadata(): Metadata {
  if (!marketingPublished()) {
    return { title: { absolute: "Clearpost" }, robots: { index: false, follow: false } };
  }
  return {
    title: { absolute: SITE_TITLE },
    description: SITE_DESCRIPTION,
    robots: { index: true, follow: true },
  };
}

export default function LandingPage() {
  if (!marketingPublished()) return <HoldingPage />;
  return (
    <MarketingFrame>
      <Hero />
      <HowItWorks />
      {/* Stage 5: checks grid (#checks). Stage 6: walkthrough form (#walkthrough). */}
      <DoesDoesnt />
      <Trust />
    </MarketingFrame>
  );
}
