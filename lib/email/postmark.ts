// Sending one email through Postmark's API (stage D; docs/notifications.md). Pure apart from the `fetch` it is
// given, so it is tested without ever calling Postmark. Relative imports only.
//
// - Plain text only, on Postmark's transactional stream ("outbound"). Open and link tracking are OFF: our links
//   must reach the reader exactly as built (open-only Clearpost page links), never rewritten through a tracker.
// - The server token goes in a header and is never logged, stored or put in an error. Postmark's own error text
//   is never kept either: only its numeric error code, with our own sentence.
// - The outcome says what to do next: "sent"; "retry" (Postmark or the network had a problem: the job tries
//   again later); "failed" (retrying cannot help: a bad address, a suppressed recipient, a rejected token).

export type PostmarkConfig = { token: string; from: string; stream: string };

export type PostmarkMessage = { to: string; subject: string; text: string; tag: string };

export type DeliveryOutcome =
  | { kind: "sent"; messageId: string }
  | { kind: "retry"; reason: string }
  | { kind: "failed"; reason: string };

export class EmailDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

export const POSTMARK_API = "https://api.postmarkapp.com/email";
const ADDRESS = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;
const TOKEN = /^[A-Za-z0-9-]{20,100}$/;

/** POSTMARK_SERVER_TOKEN and POSTMARK_FROM_ADDRESS; null when either is missing or malformed. */
export function postmarkConfigFromEnv(env: Record<string, string | undefined> = process.env): PostmarkConfig | null {
  const token = env.POSTMARK_SERVER_TOKEN?.trim() ?? "";
  const from = env.POSTMARK_FROM_ADDRESS?.trim() ?? "";
  if (!TOKEN.test(token) || !ADDRESS.test(from) || from.length > 320) return null;
  return { token, from: `Clearpost <${from}>`, stream: "outbound" };
}

/** Reserved names (RFC 2606 and 6761) and our own test domains: never sent to, so tests and seed data can't email anyone. */
export function isReservedAddress(address: string): boolean {
  const domain = address.slice(address.lastIndexOf("@") + 1).toLowerCase().replace(/\.$/, "");
  return /(^|\.)(example\.(com|net|org)|example|test|invalid|localhost)$/.test(domain);
}

// Postmark error codes where retrying cannot help (https://postmarkapp.com/developer/api/overview#error-codes).
const PERMANENT: Record<number, string> = {
  10: "Postmark rejected the server token. Check POSTMARK_SERVER_TOKEN.",
  300: "Postmark says the recipient's address is not valid.",
  400: "Postmark says the sender address is not a confirmed sender signature or domain. Check POSTMARK_FROM_ADDRESS.",
  401: "Postmark says the sender signature is not confirmed yet.",
  406: "Postmark has stopped sending to this address (it bounced or the person marked an email as spam).",
  412: "The Postmark account is waiting for approval: until then it can only send to addresses on your own domain.",
};

export async function deliverViaPostmark(cfg: PostmarkConfig, msg: PostmarkMessage, fetchImpl: typeof fetch = fetch): Promise<DeliveryOutcome> {
  let res: Response;
  try {
    res = await fetchImpl(POSTMARK_API, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": cfg.token },
      body: JSON.stringify({
        From: cfg.from,
        To: msg.to,
        Subject: msg.subject,
        TextBody: msg.text,
        MessageStream: cfg.stream,
        Tag: msg.tag,
        TrackOpens: false,
        TrackLinks: "None",
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { kind: "retry", reason: "Could not reach Postmark." };
  }
  let body: { ErrorCode?: unknown; MessageID?: unknown } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    body = {};
  }
  const code = typeof body.ErrorCode === "number" ? body.ErrorCode : null;
  if (res.ok && code === 0 && typeof body.MessageID === "string") return { kind: "sent", messageId: body.MessageID.slice(0, 100) };
  if (res.status === 401) return { kind: "failed", reason: PERMANENT[10] };
  if (code !== null && code in PERMANENT) return { kind: "failed", reason: `${PERMANENT[code]} (Postmark error ${code})` };
  if (res.status === 429 || res.status >= 500) return { kind: "retry", reason: `Postmark is busy or unavailable (HTTP ${res.status}).` };
  if (res.status === 422) return { kind: "failed", reason: `Postmark refused the email (Postmark error ${code ?? "unknown"}).` };
  return { kind: "retry", reason: `Unexpected answer from Postmark (HTTP ${res.status}).` };
}
