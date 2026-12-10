import { PersistenceError } from "@/lib/jobs/errors";

/*
  A lookup by a list of ids (`.in("invoice_id", ids)`) goes in the URL. Past roughly 220 uuids the request is
  refused (HTTP 414, URI too long), and a caller that ignored the error silently lost the rows: the review
  queue lost its department labels once a tenant had that many open invoices. So such lookups go through
  here: the ids in batches of IN_CHUNK, and any error thrown, never swallowed.
*/
export const IN_CHUNK = 100;

type Result<T> = PromiseLike<{ data: T[] | null; error: { code?: string } | null }>;

/** Runs `query` for each batch of `ids` (deduplicated) and returns every row; throws on any error. */
export async function selectInChunks<T>(ids: readonly string[], what: string, query: (batch: string[]) => Result<T>): Promise<T[]> {
  const unique = [...new Set(ids)];
  const rows: T[] = [];
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const { data, error } = await query(unique.slice(i, i + IN_CHUNK));
    if (error) throw new PersistenceError(what, error.code, "load");
    rows.push(...(data ?? []));
  }
  return rows;
}
