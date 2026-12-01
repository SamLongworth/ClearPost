import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/shell/PagePlaceholder";

export const metadata: Metadata = { title: "Review queue" };

export default function Page() {
  return <PagePlaceholder title="Review queue" note="This screen is built in Week 1, Day 5." />;
}
