import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/shell/PagePlaceholder";

export const metadata: Metadata = { title: "Suppliers" };

export default function Page() {
  return <PagePlaceholder title="Suppliers" note="Suppliers appear here once Xero is connected and synced." />;
}
