import { PageSkeleton } from "@/components/ui/Skeleton";

// Shown at once when a signed-in page is opened, while it loads (the top bar stays). It also lets Next.js
// prefetch the page's frame when a link is hovered, so moving between pages feels immediate. There is one per
// section (accounts payable, activity, connections, settings) and none on the home screen, so that "/" can
// redirect on the server (a 307) instead of streaming a skeleton first and redirecting in the browser.
export default function Loading() {
  return <PageSkeleton />;
}
