// Gmail's forwarding confirmation. When someone adds a Clearpost intake address as a forwarding address in
// Gmail, Gmail emails the address a confirmation code, which the person must type back into Gmail. That email
// arrives here, so the code is kept (digits only) and shown to the organisation's admins in Settings.
//
// Recognised only from Gmail's forwarding sender with the code in the subject, for example:
//   "(#123456789) Gmail Forwarding Confirmation - Receive Mail from jane@example.com"
// The subject itself is never stored: only the digits and the requesting address. An email that claims to be
// from Gmail but whose sender checks failed is not treated as a confirmation.

export const GMAIL_FORWARDING_SENDER = "forwarding-noreply@google.com";

export type ForwardingCode = { code: string; forAddress: string | null };

type Header = { Name?: unknown; Value?: unknown };

/** True when the receiving server recorded a failed SPF or DKIM check for this message. */
export function senderChecksFailed(headers: unknown): boolean {
  if (!Array.isArray(headers)) return false;
  for (const h of headers.slice(0, 200) as Header[]) {
    const name = typeof h?.Name === "string" ? h.Name.toLowerCase() : "";
    const value = typeof h?.Value === "string" ? h.Value.slice(0, 2000) : "";
    if (name === "received-spf" && /^\s*(fail|softfail)\b/i.test(value)) return true;
    if (name === "authentication-results" && /\b(spf|dkim)\s*=\s*(fail|softfail)\b/i.test(value)) return true;
  }
  return false;
}

export function senderEmail(p: Record<string, unknown>): string | null {
  const full = (p.FromFull as { Email?: unknown } | undefined)?.Email;
  const raw = typeof full === "string" ? full : typeof p.From === "string" ? p.From : null;
  if (!raw) return null;
  const m = raw.match(/[^\s<>"']+@[^\s<>"']+/);
  return m ? m[0].slice(0, 320) : null;
}

export function gmailForwardingCode(p: Record<string, unknown>): ForwardingCode | null {
  if (senderEmail(p)?.toLowerCase() !== GMAIL_FORWARDING_SENDER) return null;
  const subject = typeof p.Subject === "string" ? p.Subject.slice(0, 500) : "";
  const code = subject.match(/\(#\s*(\d{6,12})\s*\)/)?.[1];
  if (!code) return null;
  const addr = subject.match(/([A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,63})\s*$/)?.[1] ?? null;
  return { code, forAddress: addr };
}
