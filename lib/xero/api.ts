import { XERO_API_BASE } from "./config";
import { RateLimitError, TransientXeroError, XeroRequestError } from "./errors";
import type { FetchLike } from "./oauth";

const TIMEOUT_MS = 30_000;
/** Stop before the per-minute allowance (60) is fully spent, so other work for the org still has room. */
const MIN_REMAINING_FLOOR = 5;

export type XeroGetOptions = {
  query?: Record<string, string | number | boolean | undefined>;
  /** Sent as If-Modified-Since (UTC, yyyy-mm-ddThh:mm:ss). */
  modifiedSince?: Date | null;
};

export type RateState = { minRemaining: number | null; dayRemaining: number | null };

export type XeroApiDeps = {
  xeroTenantId: string;
  getAccessToken: (force: boolean) => Promise<string>;
  fetch?: FetchLike;
};

function formatModifiedSince(d: Date): string {
  return d.toISOString().slice(0, 19);
}

function intHeader(res: Response, name: string): number | null {
  const v = res.headers.get(name);
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Thin GET client for the Accounting API. It never logs or keeps response bodies;
 * callers get parsed JSON and errors carry only status codes.
 */
export class XeroApi {
  rate: RateState = { minRemaining: null, dayRemaining: null };

  constructor(private readonly deps: XeroApiDeps) {}

  /** Returns parsed JSON, or null for 304 Not Modified. */
  async get<T>(path: string, options: XeroGetOptions = {}): Promise<T | null> {
    if (this.rate.minRemaining !== null && this.rate.minRemaining <= MIN_REMAINING_FLOOR) {
      throw new RateLimitError(60, "MinuteLimit (self-imposed floor)");
    }
    let res = await this.send(path, options, false);
    if (res.status === 401) res = await this.send(path, options, true);
    this.rate = { minRemaining: intHeader(res, "x-minlimit-remaining"), dayRemaining: intHeader(res, "x-daylimit-remaining") };

    if (res.status === 304) return null;
    if (res.ok) return (await res.json()) as T;
    if (res.status === 429) {
      const retryAfter = intHeader(res, "retry-after") ?? 60;
      throw new RateLimitError(Math.max(1, retryAfter), res.headers.get("x-rate-limit-problem"));
    }
    if (res.status >= 500) throw new TransientXeroError(`Xero returned HTTP ${res.status} for ${path}.`);
    throw new XeroRequestError(res.status, path);
  }

  private async send(path: string, options: XeroGetOptions, forceRefresh: boolean): Promise<Response> {
    const token = await this.deps.getAccessToken(forceRefresh);
    const url = new URL(`${XERO_API_BASE}/${path.replace(/^\//, "")}`);
    for (const [k, v] of Object.entries(options.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      "xero-tenant-id": this.deps.xeroTenantId,
      Accept: "application/json",
    };
    if (options.modifiedSince) headers["If-Modified-Since"] = formatModifiedSince(options.modifiedSince);
    try {
      return await (this.deps.fetch ?? fetch)(url.toString(), { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new TransientXeroError(`Could not reach Xero for ${path}.`);
    }
  }
}
