import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/shell/PagePlaceholder";

export const metadata: Metadata = { title: "Activity log" };

export default function Page() {
  return <PagePlaceholder title="Activity log" note="The full audit trail for this organisation will appear here." />;
}
