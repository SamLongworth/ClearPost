import { XERO_API_BASE } from "./config";
import { RateLimitError, TransientXeroError, XeroRequestError, XeroValidationError } from "./errors";
import type { FetchLike } from "./oauth";

const TIMEOUT_MS = 30_000;
/** Stop before the per-minute allowance (60) is fully spent, so other work for the org still has room. */
const MIN_REMAINING_FLOOR = 5;

export type XeroGetOptions = {
  query?: Record<string, string | number | boolean | undefined>;
  /** Sent as If-Modified-Since (UTC, yyyy-mm-ddThh:mm:ss). */
  modifiedSince?: Date | null;
};

export type XeroWriteOptions = {
  query?: Record<string, string | number | boolean | undefined>;
  /**
   * Xero's Idempotency-Key header (Xero docs: remembered for 6 minutes, at most 128 characters, never to be
   * reused for a different request). Only a guard against quick retries; posting also checks for an existing
   * document itself before creating one.
   */
  idempotencyKey?: string;
};

export type RateState = { minRemaining: number | null; dayRemaining: number | null };

export type XeroApiDeps = {
  xeroTenantId: string;
  getAccessToken: (force: boolean) => Promise<string>;
  fetch?: FetchLike;
};

type Body = { json: unknown } | { bytes: Uint8Array; contentType: string } | null;

function formatModifiedSince(d: Date): string {
  return d.toISOString().slice(0, 19);
}

function intHeader(res: Response, name: string): number | null {
  const v = res.headers.get(name);
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Xero's validation messages from a 400 body, joined; the rest of the body is discarded. */
async function validationMessages(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { Message?: unknown; Elements?: { ValidationErrors?: { Message?: unknown }[] }[] };
    const msgs = (body.Elements ?? []).flatMap((e) => (e.ValidationErrors ?? []).map((v) => v.Message)).filter((m): m is string => typeof m === "string");
    const text = msgs.length ? msgs.join(" ") : typeof body.Message === "string" ? body.Message : "";
    return text.replace(/\s+/g, " ").trim().slice(0, 300);
  } catch {
    return "";
  }
}

/**
 * Thin client for the Accounting API. It never logs or keeps response bodies: callers get parsed JSON,
 * errors carry status codes, and a validation error keeps only Xero's validation message text.
 */
export class XeroApi {
  rate: RateState = { minRemaining: null, dayRemaining: null };
  private readonly deps: XeroApiDeps;

  constructor(deps: XeroApiDeps) {
    this.deps = deps;
  }

  /** Returns parsed JSON, or null for 304 Not Modified. */
  async get<T>(path: string, options: XeroGetOptions = {}): Promise<T | null> {
    const headers: Record<string, string> = {};
    if (options.modifiedSince) headers["If-Modified-Since"] = formatModifiedSince(options.modifiedSince);
    const res = await this.request("GET", path, options.query, headers, null);
    if (res.status === 304) return null;
    return (await res.json()) as T;
  }

  /** PUT a JSON body (create only, for Invoices and CreditNotes). */
  async putJson<T>(path: string, json: unknown, options: XeroWriteOptions = {}): Promise<T> {
    const headers: Record<string, string> = {};
    if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey.slice(0, 128);
    const res = await this.request("PUT", path, options.query, headers, { json });
    return (await res.json()) as T;
  }

  /** PUT raw bytes (an attachment). PUT to the same file name overwrites, so repeating it is safe. */
  async putBytes<T>(path: string, bytes: Uint8Array, contentType: string, options: XeroWriteOptions = {}): Promise<T> {
    const headers: Record<string, string> = {};
    if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey.slice(0, 128);
    const res = await this.request("PUT", path, options.query, headers, { bytes, contentType });
    return (await res.json()) as T;
  }

  private async request(method: "GET" | "PUT", path: string, query: XeroGetOptions["query"], headers: Record<string, string>, body: Body): Promise<Response> {
    if (this.rate.minRemaining !== null && this.rate.minRemaining <= MIN_REMAINING_FLOOR) {
      throw new RateLimitError(60, "MinuteLimit (self-imposed floor)");
    }
    let res = await this.send(method, path, query, headers, body, false);
    if (res.status === 401) res = await this.send(method, path, query, headers, body, true);
    this.rate = { minRemaining: intHeader(res, "x-minlimit-remaining"), dayRemaining: intHeader(res, "x-daylimit-remaining") };

    if (res.ok || res.status === 304) return res;
    if (res.status === 429) {
      const retryAfter = intHeader(res, "retry-after") ?? 60;
      throw new RateLimitError(Math.max(1, retryAfter), res.headers.get("x-rate-limit-problem"));
    }
    if (res.status >= 500) throw new TransientXeroError(`Xero returned HTTP ${res.status} for ${path.split("/")[0]}.`);
    if (res.status === 400) throw new XeroValidationError(await validationMessages(res), path.split("/")[0]);
    throw new XeroRequestError(res.status, path.split("/")[0]);
  }

  private async send(method: "GET" | "PUT", path: string, query: XeroGetOptions["query"], extra: Record<string, string>, body: Body, forceRefresh: boolean): Promise<Response> {
    const token = await this.deps.getAccessToken(forceRefresh);
    const url = new URL(`${XERO_API_BASE}/${path.replace(/^\//, "")}`);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      "xero-tenant-id": this.deps.xeroTenantId,
      Accept: "application/json",
      ...extra,
    };
    let payload: BodyInit | undefined;
    if (body && "json" in body) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body.json);
    } else if (body) {
      headers["Content-Type"] = body.contentType;
      headers["Content-Length"] = String(body.bytes.length);
      payload = Buffer.from(body.bytes);
    }
    try {
      return await (this.deps.fetch ?? fetch)(url.toString(), { method, headers, body: payload, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      // No response at all: for a PUT the document may still have been created, which posting checks for.
      throw new TransientXeroError(`Could not reach Xero for ${path.split("/")[0]}.`);
    }
  }
}
