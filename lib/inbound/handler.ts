// Inbound email (Postmark webhook): the portable core. Only Web-standard Request/Response; no Next.js,
// Vercel or Supabase imports. Everything else arrives as dependencies, so moving hosts is a new adapter.
// Design and rules: docs/inbound-email.md.
//
// Who may post: Postmark cannot sign webhooks, so the URL carries Basic Auth credentials (a shared secret),
// compared in constant time. Missing or wrong: 403 (which also stops Postmark retrying). Not configured: 503.
// Only authenticated requests that were handled get 200, including ones deliberately dropped.
//
// Which client: the unguessable token in the address (lib/inbound/address.ts). An email for no client, or for
// more than one, gets the same 200 as any other, and nothing is stored, so the endpoint never reveals which
// addresses exist. All writes for an email use the one tenant its address resolved to.
//
// Once only: the message is claimed first (unique per tenant and Postmark message id); invoice ids are derived
// from the message id and attachment number; each file hash is claimed once per tenant. A Postmark retry, the
// same email forwarded twice, or two mailboxes forwarding one email never create a second invoice.
//
// Limits: files over 10 MB, more than 10 invoice files in one email, and more than the hourly number of
// emails per address are dropped and logged with the reason; nothing over a limit is queued.
//
// Untrusted: the subject, body and headers are never stored or logged; file names are cleaned before use.
// Emailed invoices start as "received" and go through the normal reading, checks and approval flow.
// No AI calls happen inside the request.
import { createHash, timingSafeEqual } from "node:crypto";
import { sniffFile } from "../intake/sniff.ts";
import { MAX_FILES_PER_BATCH, type AcceptedMime } from "../intake/limits.ts";
import { routeEmail } from "./address.ts";
import { extractAttachments, isForwardedEmail, isOutlookItem } from "./mime.ts";
import { gmailForwardingCode, senderChecksFailed, senderEmail } from "./gmail.ts";

export type InboundLimits = {
  /** The whole webhook body (the host may refuse less: Vercel's default is 4.5 MB). */
  maxBodyBytes: number;
  /** One attachment. */
  maxFileBytes: number;
  /** Invoice files (PDF, or a PNG or JPEG large enough to be a document) in one email. */
  maxFilesPerEmail: number;
  /** Attachments of any kind looked at in one email; more and the email is dropped unread. */
  maxRawAttachments: number;
  /** Emails accepted per address in a rolling hour; later ones are dropped. */
  perAddressPerHour: number;
};
export const DEFAULT_INBOUND_LIMITS: InboundLimits = {
  maxBodyBytes: 50 * 1024 * 1024,
  maxFileBytes: 10 * 1024 * 1024,
  maxFilesPerEmail: MAX_FILES_PER_BATCH,
  maxRawAttachments: 50,
  perAddressPerHour: 30,
};

export type InboundStatus = "processed" | "ignored" | "too_large" | "too_many_attachments" | "rate_limited" | "duplicate" | "forwarding_confirmation" | "error";

export type MessageOutcome = { status: InboundStatus; reason: string | null; attachmentCount: number; acceptedCount: number };

export type EventDetail = { summary: string } & Record<string, string | number | boolean | null>;

export type InboundDeps = {
  /** Expected Basic Auth credentials, or null when not configured (then nothing is accepted). */
  credentials: { user: string; password: string } | null;
  /** This environment's inbound domain (INBOUND_EMAIL_DOMAIN), or null when not configured. */
  domain: string | null;
  tenantByToken: (token: string) => Promise<{ id: string } | null>;
  /**
   * Claims the message for the tenant: "new" (first delivery), "resume" (an earlier delivery was claimed but
   * not finished, for example it crashed and Postmark retried) or "done" (already handled).
   */
  claimMessage: (m: { tenantId: string; providerMessageId: string; fromAddress: string | null; emailMessageHash: string | null }) => Promise<{ id: string; state: "new" | "resume" | "done" }>;
  /** True if the tenant already received this same email (by its Message-ID header) as another message. */
  sameEmailSeen: (tenantId: string, emailMessageHash: string, selfId: string) => Promise<boolean>;
  /** Emails claimed for this tenant since `sinceIso`, this one excluded. */
  countRecent: (tenantId: string, sinceIso: string, selfId: string) => Promise<number>;
  /** Claims a file hash for this invoice id. Returns the earlier invoice's id when the file is already known. */
  claimAttachment: (a: { tenantId: string; sha256: string; messageRowId: string; invoiceId: string }) => Promise<{ duplicateOf: string | null }>;
  /** Stores one accepted file and creates its pending invoice (idempotent on invoiceId). */
  storeInvoice: (input: { tenantId: string; invoiceId: string; messageRowId: string; bytes: Uint8Array; mime: AcceptedMime; fileName: string }) => Promise<void>;
  saveForwardingCode: (c: { tenantId: string; messageRowId: string; code: string; forAddress: string | null }) => Promise<void>;
  /** Records the outcome (only while the message is still being received). Returns false if it was already finished. */
  finishMessage: (messageRowId: string, tenantId: string, outcome: MessageOutcome) => Promise<boolean>;
  /** Writes to the tenant's append-only audit trail. */
  logEvent: (tenantId: string, type: string, detail: EventDetail) => Promise<void>;
  /** Queues intake for the invoices (idempotent keys). */
  queueIntake: (tenantId: string, invoiceIds: string[]) => Promise<void>;
  /** A server log line for an email that reached no tenant. Never addresses or content. */
  logUnrouted: (reason: string) => void;
  limits?: InboundLimits;
  now?: () => Date;
};

const digest = (s: string) => createHash("sha256").update(s).digest();

function authorised(header: string | null, creds: InboundDeps["credentials"]): boolean {
  if (!creds || !header?.startsWith("Basic ")) return false;
  const given = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  // Both sides hashed to the same length first, so the comparison takes the same time whatever was sent.
  return timingSafeEqual(digest(given), digest(`${creds.user}:${creds.password}`));
}

/** A stable invoice id for attachment `index` of this message, so a retried delivery maps to the same invoices. */
export function invoiceIdFor(tenantId: string, providerMessageId: string, index: number): string {
  const h = createHash("sha256").update(`clearpost.inbound:${tenantId}:${providerMessageId}:${index}`).digest("hex");
  // Formatted as a version-4-shaped UUID (the variant and version nibbles set), from the hash.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** A display-safe file name: letters, digits, dot, dash, underscore and space only; at most 120 characters. */
export function safeName(n: unknown): string {
  const s = typeof n === "string" ? n : "attachment";
  return s.replace(/[^\w.\- ]+/g, "_").trim().slice(0, 120) || "attachment";
}

/** SHA-256 of the email's own Message-ID header (lower-cased), or null if it has none. The header is not kept. */
export function emailMessageHash(headers: unknown): string | null {
  if (!Array.isArray(headers)) return null;
  for (const h of headers.slice(0, 200) as { Name?: unknown; Value?: unknown }[]) {
    if (typeof h?.Name === "string" && h.Name.toLowerCase() === "message-id" && typeof h.Value === "string" && h.Value.trim()) {
      return createHash("sha256").update(h.Value.trim().toLowerCase().slice(0, 1000)).digest("hex");
    }
  }
  return null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;
const ok = () => new Response("OK", { status: 200 });

export async function handleInboundEmail(req: Request, deps: InboundDeps): Promise<Response> {
  const limits = deps.limits ?? DEFAULT_INBOUND_LIMITS;
  const now = deps.now ?? (() => new Date());
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!deps.credentials || !deps.domain) return new Response("Not configured", { status: 503 }); // Postmark retries until it is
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
  const messageId = typeof payload.MessageID === "string" ? payload.MessageID.trim().slice(0, 200) : "";
  if (!messageId) return new Response("Bad request", { status: 400 });

  // ---------------------------------------------------------------- which client
  const route = routeEmail(payload, deps.domain);
  if (!route.ok) {
    deps.logUnrouted(route.reason === "ambiguous" ? "addressed to more than one client" : "not addressed to a client");
    return ok();
  }
  const tenant = await deps.tenantByToken(route.token);
  if (!tenant) {
    deps.logUnrouted("no client has this address");
    return ok(); // the same answer as a delivered email: addresses cannot be probed
  }
  const tenantId = tenant.id;

  // ---------------------------------------------------------------- once only
  const rawAttachments = Array.isArray(payload.Attachments) ? payload.Attachments : [];
  const hash = emailMessageHash(payload.Headers);
  const claim = await deps.claimMessage({ tenantId, providerMessageId: messageId, fromAddress: senderEmail(payload), emailMessageHash: hash });
  const msg = { inbound_message_id: claim.id };
  if (claim.state === "done") {
    await deps.logEvent(tenantId, "email.duplicate", { summary: "The same email was delivered again by the email service. It had already been handled, so nothing new was created.", ...msg });
    return ok();
  }
  if (claim.state === "new") {
    await deps.logEvent(tenantId, "email.received", { summary: `Email received, with ${plural(rawAttachments.length, "attachment")}.`, attachments: rawAttachments.length, ...msg });
  }

  // Marking the message finished comes LAST: if anything before it fails, the request fails, Postmark retries,
  // and the retry resumes (every step is idempotent). Finishing first would turn that retry into "already
  // handled" and lose the queued work or the audit line.
  const finish = async (outcome: MessageOutcome, eventType: string, summary: string, invoiceIds: string[] = []) => {
    if (invoiceIds.length) await deps.queueIntake(tenantId, invoiceIds);
    await deps.logEvent(tenantId, eventType, { summary, status: outcome.status, attachments: outcome.attachmentCount, accepted: outcome.acceptedCount, ...msg });
    await deps.finishMessage(claim.id, tenantId, outcome);
    return ok();
  };
  const drop = (status: InboundStatus, reason: string, eventType = "email.dropped") =>
    finish({ status, reason, attachmentCount: rawAttachments.length, acceptedCount: 0 }, eventType, `${eventType === "email.duplicate" ? "Duplicate email" : "Email dropped"}: ${reason}`);

  // ---------------------------------------------------------------- limits on the email as a whole
  const recent = await deps.countRecent(tenantId, new Date(now().getTime() - 3_600_000).toISOString(), claim.id);
  if (recent >= limits.perAddressPerHour) {
    return drop("rate_limited", `More than ${limits.perAddressPerHour} emails arrived at this address in the last hour. Nothing in this email was read. Upload its invoices in Clearpost if they are needed.`);
  }
  if (hash && (await deps.sameEmailSeen(tenantId, hash, claim.id))) {
    return drop("duplicate", "This email was already received (it was forwarded more than once). Nothing new was created.", "email.duplicate");
  }

  // ---------------------------------------------------------------- Gmail's forwarding confirmation
  const forwarding = gmailForwardingCode(payload);
  if (forwarding) {
    if (senderChecksFailed(payload.Headers)) return drop("ignored", "It looked like a Gmail forwarding confirmation, but the sender checks failed, so it was not trusted.");
    await deps.saveForwardingCode({ tenantId, messageRowId: claim.id, code: forwarding.code, forAddress: forwarding.forAddress });
    return finish(
      { status: "forwarding_confirmation", reason: "Gmail forwarding confirmation code received. An admin can see it in Settings.", attachmentCount: 0, acceptedCount: 0 },
      "email.forwarding_confirmation",
      "Gmail forwarding confirmation code received. Admins can see it in Settings > Email intake.",
    );
  }

  if (rawAttachments.length > limits.maxRawAttachments) {
    return drop("too_many_attachments", `The email had ${rawAttachments.length} attachments. At most ${limits.maxRawAttachments} are looked at, so none were read. Send the invoices in smaller batches or upload them.`);
  }

  // ---------------------------------------------------------------- each attachment
  const candidates: { index: number; name: string; bytes: Uint8Array; mime: AcceptedMime }[] = [];
  const skipped: string[] = [];
  const tooLarge: string[] = [];
  for (const [index, raw] of rawAttachments.entries()) {
    const a = (raw ?? {}) as { Name?: unknown; Content?: unknown; ContentLength?: unknown; ContentType?: unknown };
    const name = safeName(a.Name);
    const declaredLength = typeof a.ContentLength === "number" ? a.ContentLength : 0;
    if (declaredLength > limits.maxFileBytes || (typeof a.Content === "string" && a.Content.length * 0.75 > limits.maxFileBytes + 4)) {
      tooLarge.push(`${name}: over ${mb(limits.maxFileBytes)}`);
      continue;
    }
    if (typeof a.Content !== "string") continue;
    const bytes = new Uint8Array(Buffer.from(a.Content, "base64"));
    if (bytes.length > limits.maxFileBytes) {
      tooLarge.push(`${name}: over ${mb(limits.maxFileBytes)}`);
      continue;
    }
    // Outlook's own item format cannot be opened: say what to do instead.
    if (isOutlookItem(a)) {
      skipped.push(`${name}: an Outlook item (.msg). Forward the email itself (Forward or Redirect), not as an attachment`);
      continue;
    }
    // An email forwarded AS an attachment (.eml): its own attachments are read, with the same rules. Their
    // invoice ids are numbered apart from the top-level attachments (1000 per forwarded email), so a retried
    // delivery maps to the same invoices.
    if (isForwardedEmail(a)) {
      const inner = extractAttachments(bytes);
      if (!inner.length) skipped.push(`${name}: a forwarded email with no attachments`);
      for (const [j, f] of inner.entries()) {
        const innerName = safeName(f.name);
        if (f.bytes.length > limits.maxFileBytes) {
          tooLarge.push(`${innerName} (in ${name}): over ${mb(limits.maxFileBytes)}`);
          continue;
        }
        const s = await sniffFile(f.bytes);
        if (!s.ok) {
          if (s.reason !== "tiny_image") skipped.push(`${innerName} (in ${name}): ${s.message}`);
          continue;
        }
        candidates.push({ index: 1000 * (index + 1) + j, name: innerName, bytes: f.bytes, mime: s.mime });
      }
      continue;
    }
    // The same file rules as uploads (the bytes decide, not the name or declared type). Logos and signature
    // images are skipped quietly; they are expected in email.
    const sniff = await sniffFile(bytes);
    if (!sniff.ok) {
      if (sniff.reason !== "tiny_image") skipped.push(`${name}: ${sniff.message}`);
      continue;
    }
    candidates.push({ index, name, bytes, mime: sniff.mime });
  }
  if (candidates.length > limits.maxFilesPerEmail) {
    return drop("too_many_attachments", `The email had ${candidates.length} invoice files. The limit is ${limits.maxFilesPerEmail} per email, so none were read. Send them in smaller batches or upload them.`);
  }

  const accepted: string[] = [];
  const duplicates: string[] = [];
  for (const c of candidates) {
    const sha = createHash("sha256").update(c.bytes).digest("hex");
    const invoiceId = invoiceIdFor(tenantId, messageId, c.index);
    const { duplicateOf } = await deps.claimAttachment({ tenantId, sha256: sha, messageRowId: claim.id, invoiceId });
    if (duplicateOf) {
      duplicates.push(c.name);
      continue;
    }
    await deps.storeInvoice({ tenantId, invoiceId, messageRowId: claim.id, bytes: c.bytes, mime: c.mime, fileName: c.name });
    accepted.push(invoiceId);
  }

  // ---------------------------------------------------------------- the outcome
  const notes = [
    ...(tooLarge.length ? [`too large to read: ${tooLarge.join("; ")} (upload them in Clearpost instead)`] : []),
    ...(duplicates.length ? [`already received earlier, not added again: ${duplicates.join("; ")}`] : []),
    ...(skipped.length ? [`not read: ${skipped.join("; ")}`] : []),
  ];
  const detail = notes.length ? notes.join(". ") : null;
  const outcome = (status: InboundStatus, reason: string | null): MessageOutcome => ({ status, reason, attachmentCount: rawAttachments.length, acceptedCount: accepted.length });

  if (accepted.length) {
    const status = tooLarge.length ? "too_large" : "processed";
    const summary = `Email accepted: ${plural(accepted.length, "invoice")} queued for reading.${detail ? ` Also ${detail}.` : ""}`;
    return finish(outcome(status, detail), "email.accepted", summary, accepted);
  }
  if (tooLarge.length) return drop("too_large", `${detail}.`);
  if (duplicates.length && !skipped.length) return drop("duplicate", `Every invoice file in this email was already received, so nothing new was created (${duplicates.join("; ")}).`, "email.duplicate");
  if (!rawAttachments.length) return drop("ignored", "The email had no attachments.");
  return drop("ignored", detail ? `No invoice files were found: ${detail}.` : "No invoice files were found (only images too small to be invoices).");
}
