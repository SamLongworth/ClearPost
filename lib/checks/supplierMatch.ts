import type { SupplierMatch, SupplierRecord } from "./types.ts";

/*
  Supplier matching, by code. In order: exact name, normalised name, VAT number (all three count as a
  match), then an archived contact matched by any of those (a warning), then a close-but-not-equal name
  (fuzzy: a warning, never a match on its own), else no match (a new supplier).
*/

const SUFFIXES = new Set(["ltd", "limited", "llp", "plc"]);

/** Case, punctuation, "&"/"and" and company suffixes (Ltd, Limited, LLP, PLC) are ignored. */
export function normaliseName(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  while (words.length > 1 && SUFFIXES.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}

/** VAT numbers compared by their characters only, with a leading GB country code dropped. */
export function normaliseVatNumber(v: string | null): string | null {
  if (!v) return null;
  const s = v.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^GB/, "");
  return s.length >= 9 ? s : null;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Similarity from 0 to 1 between two normalised names. */
export function nameSimilarity(a: string, b: string): number {
  const x = normaliseName(a);
  const y = normaliseName(b);
  const longest = Math.max(x.length, y.length);
  return longest === 0 ? 0 : 1 - levenshtein(x, y) / longest;
}

export const FUZZY_MIN = 0.85;

export function matchSupplier(printed: { name: string | null; vatNumber: string | null }, suppliers: SupplierRecord[]): SupplierMatch {
  const name = printed.name?.trim() ?? "";
  const norm = name ? normaliseName(name) : "";
  const vat = normaliseVatNumber(printed.vatNumber);
  const byExact = (s: SupplierRecord) => name !== "" && s.name.trim() === name;
  const byNorm = (s: SupplierRecord) => norm !== "" && normaliseName(s.name) === norm;
  const byVat = (s: SupplierRecord) => vat !== null && normaliseVatNumber(s.taxNumber) === vat;

  const active = suppliers.filter((s) => s.active);
  const archived = suppliers.filter((s) => !s.active);
  for (const [method, test] of [["exact", byExact], ["normalised", byNorm], ["vat_number", byVat]] as const) {
    const hits = active.filter(test);
    if (hits.length === 1) return { supplier: hits[0], method };
    if (hits.length > 1) return { supplier: null, method: "none" }; // ambiguous: never guess between contacts
  }
  const old = archived.filter((s) => byExact(s) || byNorm(s) || byVat(s));
  if (old.length === 1) return { supplier: old[0], method: "archived" };

  if (norm) {
    const scored = active.map((s) => ({ s, score: nameSimilarity(name, s.name) })).filter((x) => x.score >= FUZZY_MIN).sort((a, b) => b.score - a.score);
    // Only a clear best candidate is offered, and only as a warning.
    if (scored.length === 1 || (scored.length > 1 && scored[0].score - scored[1].score >= 0.05)) return { supplier: scored[0].s, method: "fuzzy" };
  }
  return { supplier: null, method: "none" };
}
