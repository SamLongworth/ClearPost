// The catalogue of modules an organisation can hold. Which ones an organisation has is decided by the database
// (module_entitlements, migrations 0047 and 0048); this list only says how each one appears in the app. Its keys
// must match public.modules. A plain list, not a plugin system.
export type ModuleKey = "ap";
export type ModuleDef = { key: ModuleKey; name: string; description: string; href: string };

export const MODULES: ModuleDef[] = [
  {
    key: "ap",
    name: "Accounts payable",
    description: "Supplier invoices from your mailbox, coded and checked, then posted to Xero as draft bills after approval.",
    href: "/payables",
  },
];

export type HomeDestination = { kind: "none" } | { kind: "single"; href: string } | { kind: "choose"; modules: ModuleDef[] };

/** Where the home screen sends someone: no module (a message), exactly one (straight in), or a choice. */
export function homeDestination(active: readonly string[], catalogue: readonly ModuleDef[] = MODULES): HomeDestination {
  const mine = catalogue.filter((m) => active.includes(m.key));
  if (mine.length === 0) return { kind: "none" };
  if (mine.length === 1) return { kind: "single", href: mine[0].href };
  return { kind: "choose", modules: [...mine] };
}

/** Keeps the query string when the home screen forwards someone (for example /?xero=connected). */
export function withQuery(href: string, params: Record<string, string | string[] | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === "string") q.append(k, v);
    else if (Array.isArray(v)) for (const x of v) q.append(k, x);
  }
  const s = q.toString();
  return s ? `${href}?${s}` : href;
}

/** The address shown to people whose organisation has no module (NEXT_PUBLIC_CONTACT_EMAIL), if it is set and valid. */
export function contactEmail(value: string | undefined = process.env.NEXT_PUBLIC_CONTACT_EMAIL): string | null {
  const v = value?.trim() ?? "";
  return /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(v) ? v : null;
}
