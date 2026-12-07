import Link from "next/link";
import { Button } from "@/components/ui/Button";

/**
 * The review queue's search: a supplier name or invoice number, across every invoice of any status and date
 * (the page runs the search; this is only the form). `plainLinks` renders the Clear search link as a plain anchor,
 * for the marketing site's inert fragments, which must never prefetch; the markup is the same.
 */
export function QueueSearchForm({ query, plainLinks }: { query: string | null; plainLinks?: boolean }) {
  return (
    <form role="search" aria-label="Find invoices" method="get" action="/review-queue" className="flex items-center gap-2">
      <label className="sr-only" htmlFor="queue-search">
        Supplier or invoice number
      </label>
      <input
        id="queue-search"
        type="search"
        name="q"
        defaultValue={query ?? ""}
        maxLength={100}
        placeholder="Supplier or invoice number"
        className="h-(--h-button-sm) w-[240px] max-w-full rounded-control border border-line-strong bg-surface px-2 text-ink placeholder:text-muted"
      />
      <Button type="submit" size="sm">
        Search
      </Button>
      {query ? (
        plainLinks ? (
          // eslint-disable-next-line @next/next/no-html-link-for-pages -- inert marketing fragment: a plain anchor, so Next never prefetches it
          <a href="/review-queue" className="whitespace-nowrap text-[12px]">
            Clear search
          </a>
        ) : (
          <Link href="/review-queue" className="whitespace-nowrap text-[12px]">
            Clear search
          </Link>
        )
      ) : null}
    </form>
  );
}
