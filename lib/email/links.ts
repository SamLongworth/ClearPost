// Links in emails. A link only ever OPENS a page in Clearpost: it carries no token, no query string and no
// action, and the page needs a signed-in session with two-step verification. Decisions are made only by the
// buttons on the page (POST server actions calling the database functions), never by following a link.
//   - Budget holders' emails link to the portal: <base>/portal/<request id>.
//   - The requester (AP staff, who cannot open the portal) gets their own invoice screen:
//     <base>/review-queue/<invoice id>.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class EmailConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailConfigError";
  }
}

/** The app's base address from APP_BASE_URL (http or https, no query or fragment). Names the variable only. */
export function appBase(env: Record<string, string | undefined> = process.env): string {
  const raw = env.APP_BASE_URL?.trim();
  let u: URL | null = null;
  try {
    u = raw ? new URL(raw) : null;
  } catch {
    u = null;
  }
  if (!u || !/^https?:$/.test(u.protocol) || u.search || u.hash || u.username || u.password) {
    throw new EmailConfigError("APP_BASE_URL is missing or is not a plain http(s) address, so email links cannot be built.");
  }
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

function link(base: string, path: "portal" | "review-queue", id: string): string {
  if (!UUID.test(id)) throw new EmailConfigError("An email link needs a valid id.");
  return `${base}/${path}/${id.toLowerCase()}`;
}

/** A budget holder's link: their request in the portal. */
export const portalLink = (base: string, requestId: string) => link(base, "portal", requestId);

/** The requester's link: the invoice in the AP app. */
export const invoiceLink = (base: string, invoiceId: string) => link(base, "review-queue", invoiceId);

/**
 * An invitation's one-time link. Unlike every other email link it carries a token (Supabase's hashed invite
 * token), so the outbox keeps it only until the invitation is accepted. It opens a page with an Accept button;
 * only pressing the button uses the token, so a mail scanner opening the link cannot use it up.
 */
export function invitationLink(base: string, tokenHash: string, type: "invite" | "magiclink" | "recovery" = "invite"): string {
  if (!/^[0-9a-f]{40,128}$/.test(tokenHash)) throw new EmailConfigError("An invitation needs a valid token.");
  if (type !== "invite" && type !== "magiclink" && type !== "recovery") throw new EmailConfigError("Unknown invitation type.");
  return `${base}/auth/accept?token_hash=${tokenHash}&type=${type}`;
}

export function isInvitationLink(value: string, base: string): boolean {
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}/auth/accept\\?token_hash=[0-9a-f]{40,128}&type=(invite|magiclink|recovery)$`).test(value);
}

/** Whole pages an email may open (stage D): the queue, the suppliers list, and the Xero connection page. */
export const PAGE_PATHS = ["review-queue", "suppliers", "connections/xero"] as const;
export type PagePath = (typeof PAGE_PATHS)[number];

/** A link to one of PAGE_PATHS: no id, no query, nothing else. */
export function pageLink(base: string, path: PagePath): string {
  if (!PAGE_PATHS.includes(path)) throw new EmailConfigError("An email may only link to a fixed Clearpost page.");
  return `${base}/${path}`;
}

/** True only for a link this module builds: an id-only page path, or one of the fixed pages; nothing else. */
export function isOpenOnlyLink(value: string, base: string): boolean {
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (PAGE_PATHS.some((p) => value === `${base}/${p}`)) return true;
  return new RegExp(`^${escaped}/(portal|review-queue)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`).test(value);
}
