import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/marketing/metadata";
import { indexable } from "@/lib/marketing/publish";

// robots.txt. Search engines may crawl the marketing pages only in production once they are published; never
// staging, never the app (it is behind sign-in anyway).
export default function robots(): MetadataRoute.Robots {
  if (!indexable()) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: ["/$", "/privacy"], disallow: "/" },
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
