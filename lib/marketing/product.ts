// The product screenshots on the landing page, retaken from the seeded sample organisation by
// `npm run marketing:screens` (screens/marketing-screenshots.spec.ts). The manifest holds each file's size in CSS
// pixels (the files themselves are 2x), so every image has explicit dimensions and nothing shifts as it loads.
import manifest from "../../public/marketing/product/manifest.json";

export type ShotName = "review-queue" | "invoice-detail" | "bank-details" | "checks" | "approval-bar" | "portal";

export const SHOTS: Record<ShotName, { src: string; width: number; height: number }> = Object.fromEntries(
  (Object.keys(manifest) as ShotName[]).map((name) => [name, { src: `/marketing/product/${name}.png`, ...manifest[name] }]),
) as Record<ShotName, { src: string; width: number; height: number }>;
