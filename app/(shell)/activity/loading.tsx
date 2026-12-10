import { PageSkeleton } from "@/components/ui/Skeleton";

// Shown at once when a signed-in page is opened, while it loads (the top bar stays). It also lets Next.js
// prefetch the page's frame when a link is hovered, so moving between pages feels immediate.
export default function Loading() {
  return <PageSkeleton />;
}
