import type { Metadata } from "next";
import Link from "next/link";
import { Wordmark } from "@/components/brand/Wordmark";

export const metadata: Metadata = { title: "Page not found", robots: { index: false } };

// Any address that matches no page, outside the signed-in app.
export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-start gap-4 bg-page px-8 py-10">
      <Wordmark height={22} />
      <h1 className="m-0 mt-6 text-[22px] font-semibold tracking-[-0.015em]">Page not found</h1>
      <p className="m-0 max-w-[560px] text-ink-secondary">There is no page at this address. Check it, or go to the home page.</p>
      <Link href="/">Go to the home page</Link>
    </main>
  );
}
