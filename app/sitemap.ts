import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/marketing/metadata";
import { PRIVACY_DRAFT } from "@/lib/marketing/privacy";
import { indexable } from "@/lib/marketing/publish";

// sitemap.xml: the marketing pages, once they may be indexed (the privacy policy once it is no longer a draft).
export default function sitemap(): MetadataRoute.Sitemap {
  if (!indexable()) return [];
  const base = siteUrl();
  return [{ url: `${base}/` }, ...(PRIVACY_DRAFT ? [] : [{ url: `${base}/privacy` }])];
}
