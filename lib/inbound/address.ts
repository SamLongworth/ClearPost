// Client intake addresses: `invoices-<token>@<INBOUND_EMAIL_DOMAIN>`. The token is the tenant's 32-character
// random inbound_token (122 random bits, unique per tenant, and per environment because each environment has
// its own database); staging and production use different inbound subdomains. Pure functions, no imports, so
// the handler stays portable. The older `invoices+<token>@` form (plus addressing) is still understood.

export const TOKEN_RE = /^[a-f0-9]{32}$/;
const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** The configured inbound domain, lower-cased, or null if it is missing or not a plain host name. */
export function inboundDomain(raw: string | undefined | null): string | null {
  const d = raw?.trim().toLowerCase().replace(/^@/, "") ?? "";
  return DOMAIN_RE.test(d) ? d : null;
}

/** The address shown to the tenant's admins. */
export function intakeAddress(token: string, domain: string): string {
  return `invoices-${token}@${domain}`;
}

/** The token in an address's local part: `<token>`, `invoices-<token>` or `invoices+<token>`. */
export function tokenFromLocalPart(local: string): string | null {
  const m = local.toLowerCase().match(/^(?:[a-z0-9]{1,30}[-+.])?([a-f0-9]{32})$/);
  return m ? m[1] : null;
}

const ADDRESS_IN_TEXT = /[^\s<>,;:"'()[\]]+@[^\s<>,;:"'()[\]]+/g;

function addressesIn(v: unknown): string[] {
  if (typeof v !== "string") return [];
  return [...v.slice(0, 20_000).matchAll(ADDRESS_IN_TEXT)].map((m) => m[0]);
}

function tokensAt(addresses: string[], domain: string): Set<string> {
  const out = new Set<string>();
  for (const a of addresses) {
    const at = a.lastIndexOf("@");
    if (at < 1) continue;
    if (a.slice(at + 1).toLowerCase().replace(/\.$/, "") !== domain) continue;
    const t = tokenFromLocalPart(a.slice(0, at));
    if (t) out.add(t);
  }
  return out;
}

export type Routing = { ok: true; token: string } | { ok: false; reason: "no_address" | "ambiguous" };

/**
 * Which client an inbound email is for. Only addresses at our own inbound domain count. The envelope
 * recipient (Postmark's OriginalRecipient, or its MailboxHash for the plus form) decides when it names a
 * client. Otherwise the To, Cc and Bcc addresses must name exactly one client: an email addressed to two
 * clients is not delivered to either, so nothing is ever written to the wrong organisation.
 */
export function routeEmail(p: Record<string, unknown>, domain: string): Routing {
  const envelope = tokensAt(addressesIn(p.OriginalRecipient), domain);
  const hash = typeof p.MailboxHash === "string" && TOKEN_RE.test(p.MailboxHash.toLowerCase()) ? p.MailboxHash.toLowerCase() : null;
  if (hash && envelope.size === 0) envelope.add(hash);
  if (envelope.size === 1) return { ok: true, token: [...envelope][0] };
  if (envelope.size > 1) return { ok: false, reason: "ambiguous" };

  const listed: string[] = [];
  for (const k of ["To", "Cc", "Bcc"]) listed.push(...addressesIn(p[k]));
  for (const k of ["ToFull", "CcFull", "BccFull"]) {
    const arr = p[k];
    if (Array.isArray(arr)) for (const e of arr.slice(0, 200)) listed.push(...addressesIn((e as { Email?: unknown } | null)?.Email));
  }
  const tokens = tokensAt(listed, domain);
  if (tokens.size === 1) return { ok: true, token: [...tokens][0] };
  return { ok: false, reason: tokens.size === 0 ? "no_address" : "ambiguous" };
}
