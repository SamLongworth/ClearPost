// Inbound email (Postmark webhook): the portable core. Only Web-standard Request/Response; no Next.js,
// Vercel or Supabase imports. Everything else arrives as dependencies, so moving hosts is a new adapter.
// Design: docs/inbound-email.md.
//
// - Postmark cannot sign webhooks, so the endpoint is protected by HTTP Basic Auth (wrong or missing: 403,
//   which also stops Postmark retrying) and by an unguessable per-tenant token in the address
//   (`invoices+<token>@...`, delivered as MailboxHash). An unknown token gets 200 and nothing is stored, so
//   the endpoint never reveals which tokens exist.
// - Postmark retries anything but 200, so the handler is idempotent: invoice ids are derived from the message
//   id and attachment number, files are written to fixed paths, and jobs use fixed idempotency keys.
// - It stores files and queues work only; no AI calls inside the request.
// - The subject line and body are never stored or logged, and nothing logs file contents.
import { createHash, timingSafeEqual } from "node:crypto";
import { sniffFile } from "../intake/sniff.ts";
import type { AcceptedMime } from "../intake/limits.ts";

export type InboundLimits = { maxBodyBytes: number; maxFileBytes: number; maxAttachments: number };
export const DEFAULT_INBOUND_LIMITS: InboundLimits = { maxBodyBytes: 50 * 1024 * 1024, maxFileBytes: 10 * 1024 * 1024, maxAttachments: 20 };

export type InboundMessageRecord = {
  tenantId: string;
  providerMessageId: string;
  fromAddress: string | null;
  attachmentCount: number;
  acceptedCount: number;
  status: "processed" | "ignored" | "too_large" | "error";
  reason: string | null;
};

export type InboundDeps = {
  /** Expected Basic Auth credentials, or null when not configured (then nothing is accepted). */
  credentials: { user: string; password: string } | null;
  tenantByToken: (token: string) => Promise<{ id: string } | null>;
  /** True if this message was already handled for this tenant (a Postmark retry). */
  alreadyHandled: (tenantId: string, providerMessageId: string) => Promise<boolean>;
  /** Stores one accepted file and creates its invoice (idempotent on invoiceId); returns nothing. */
  storeInvoice: (input: { tenantId: string; invoiceId: string; bytes: Uint8Array; mime: AcceptedMime; fileName: string }) => Promise<void>;
  /** Records the message (idempotent on tenant + message id), linking the invoices created. */
  recordMessage: (record: InboundMessageRecord, invoiceIds: string[]) => Promise<void>;
  /** Queues intake for the invoices (idempotent keys), and may start a worker after the response. */
  queueIntake: (tenantId: string, invoiceIds: string[]) => Promise<void>;
  limits?: InboundLimits;
};

const TOKEN = /^[a-f0-9]{32}$/;

function authorised(header: string | null, creds: InboundDeps["credentials"]): boolean {
  if (!creds || !header?.startsWith("Basic ")) return false;
  let decoded = "";
  try {
    decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  } catch {
    return false;
  }
  const expected = Buffer.from(`${creds.user}:${creds.password}`);
  const given = Buffer.from(decoded);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The tenant token from the plus part of the address: MailboxHash, or the To/OriginalRecipient addresses. */
export function tokenFrom(p: Record<string, unknown>): string | null {
  const candidates: unknown[] = [p.MailboxHash];
  if (Array.isArray(p.ToFull)) for (const t of p.ToFull) candidates.push((t as { MailboxHash?: unknown })?.MailboxHash);
  for (const a of [p.OriginalRecipient, p.To]) {
    if (typeof a === "string") for (const m of a.matchAll(/\+([a-f0-9]{32})@/gi)) candidates.push(m[1]);
  }
  for (const c of candidates) if (typeof c === "string" && TOKEN.test(c.toLowerCase())) return c.toLowerCase();
  return null;
}

/** A stable invoice id for attachment `index` of this message, so a retried delivery maps to the same invoices. */
export function invoiceIdFor(tenantId: string, providerMessageId: string, index: number): string {
  const h = createHash("sha256").update(`clearpost.inbound:${tenantId}:${providerMessageId}:${index}`).digest("hex");
  // Formatted as a version-4-shaped UUID (the variant and version nibbles set), from the hash.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function safeName(n: unknown): string {
  const s = typeof n === "string" ? n : "attachment";
  return s.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "attachment";
}

const ok = () => new Response("OK", { status: 200 });

export async function handleInboundEmail(req: Request, deps: InboundDeps): Promise<Response> {
  const limits = deps.limits ?? DEFAULT_INBOUND_LIMITS;
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!deps.credentials) return new Response("Not configured", { status: 503 }); // Postmark retries until it is
  if (!authorised(req.headers.get("authorization"), deps.credentials)) return new Response("Forbidden", { status: 403 });

  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > limits.maxBodyBytes) return new Response("Too large", { status: 413 });
  let payload: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > limits.maxBodyBytes) return new Response("Too large", { status: 413 });
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return new Response("Bad request", { status: 400 });
    payload = parsed as Record<string, unknown>;
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  const token = tokenFrom(payload);
  if (!token) return ok(); // not addressed to a tenant: accept and store nothing
  const tenant = await deps.tenantByToken(token);
  if (!tenant) return ok(); // unknown token: same answer, nothing stored
  const messageId = typeof payload.MessageID === "string" ? payload.MessageID.trim().slice(0, 200) : "";
  if (!messageId) return new Response("Bad request", { status: 400 });
  if (await deps.alreadyHandled(tenant.id, messageId)) return ok();

  const fromAddress = typeof (payload.FromFull as { Email?: unknown } | undefined)?.Email === "string" ? ((payload.FromFull as { Email: string }).Email.slice(0, 320)) : typeof payload.From === "string" ? payload.From.slice(0, 320) : null;
  const attachments = Array.isArray(payload.Attachments) ? payload.Attachments.slice(0, limits.maxAttachments) : [];
  const accepted: string[] = [];
  const reasons: string[] = [];
  let tooLarge = 0;

  for (const [index, raw] of attachments.entries()) {
    const a = raw as { Name?: unknown; Content?: unknown; ContentLength?: unknown };
    const name = safeName(a.Name);
    const declaredLength = typeof a.ContentLength === "number" ? a.ContentLength : 0;
    if (declaredLength > limits.maxFileBytes || (typeof a.Content === "string" && a.Content.length * 0.75 > limits.maxFileBytes + 4)) {
      tooLarge++;
      reasons.push(`${name}: over ${Math.round(limits.maxFileBytes / 1024 / 1024)} MB`);
      continue;
    }
    if (typeof a.Content !== "string") continue;
    const bytes = new Uint8Array(Buffer.from(a.Content, "base64"));
    if (bytes.length > limits.maxFileBytes) {
      tooLarge++;
      reasons.push(`${name}: over ${Math.round(limits.maxFileBytes / 1024 / 1024)} MB`);
      continue;
    }
    // The same file rules as uploads (magic bytes, not the declared type). Logos, signatures and other
    // attachments are skipped quietly; they are expected in email.
    const sniff = await sniffFile(bytes);
    if (!sniff.ok) {
      if (sniff.reason !== "tiny_image" && sniff.reason !== "unsupported_type") reasons.push(`${name}: ${sniff.message}`);
      continue;
    }
    const invoiceId = invoiceIdFor(tenant.id, messageId, index);
    await deps.storeInvoice({ tenantId: tenant.id, invoiceId, bytes, mime: sniff.mime, fileName: name });
    accepted.push(invoiceId);
  }
  if (Array.isArray(payload.Attachments) && payload.Attachments.length > limits.maxAttachments) reasons.push(`Only the first ${limits.maxAttachments} attachments were read.`);

  const status: InboundMessageRecord["status"] = tooLarge > 0 ? "too_large" : accepted.length > 0 ? "processed" : "ignored";
  const reason =
    status === "too_large"
      ? `Some attachments are too large to read: ${reasons.join("; ")}. Upload them in Clearpost instead.`
      : accepted.length === 0
        ? attachments.length === 0
          ? "The email had no attachments."
          : reasons.length
            ? `No invoice files were found: ${reasons.join("; ")}.`
            : "No invoice files were found (only images too small to be invoices, or other file types)."
        : reasons.length
          ? reasons.join("; ")
          : null;
  await deps.recordMessage(
    { tenantId: tenant.id, providerMessageId: messageId, fromAddress, attachmentCount: attachments.length, acceptedCount: accepted.length, status, reason },
    accepted,
  );
  if (accepted.length) await deps.queueIntake(tenant.id, accepted);
  return ok();
}
