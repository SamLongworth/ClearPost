// What must be true before the marketing site goes out in production (docs/LANDING_REDESIGN.md section 5), and
// what is still draft. Production refuses to build or start with any of it outstanding; staging builds and shows a
// "staging, draft content" notice on the marketing pages listing what is still to do.
// Imports use .ts extensions so the build guard (plain Node) can load this file too.
import { PRIVACY_DRAFT } from "./privacy.ts";
import { leadAlertConfig } from "./leadAlert.ts";
import { CLAIMS_FLAG, guaranteeWritten, MARKETING_FLAGS, OPTIONAL_BLOCK_FLAGS, PLACEHOLDERS, proofQuoteWritten } from "./site.ts";

type Env = Record<string, string | undefined>;

const PLACEHOLDER = /\[\[[A-Z0-9_]+\]\]/g;

/** Settings the production marketing site needs. Each problem names the variable and the rule, never a value. */
export function marketingEnvProblems(env: Env): string[] {
  const problems: string[] = [];
  for (const flag of ["MARKETING_PUBLISHED", ...MARKETING_FLAGS]) {
    const v = env[flag]?.trim();
    if (v !== "true" && v !== "false") problems.push(`${flag} must be set to "true" or "false" (not left unset).`);
  }
  // The owner's launch switch: every claim on the page has been checked (docs/landing-claims.md). Staging ignores it.
  if (env[CLAIMS_FLAG]?.trim() !== "true") problems.push(`${CLAIMS_FLAG} must be "true": set it at launch, once every claim on the page is true (docs/landing-claims.md).`);
  // Optional blocks: unset means off; if set it must be true or false; on, it needs its content.
  for (const flag of OPTIONAL_BLOCK_FLAGS) {
    const v = env[flag]?.trim();
    if (v !== undefined && v !== "" && v !== "true" && v !== "false") problems.push(`${flag} must be "true" or "false" if it is set.`);
  }
  if (env.MARKETING_PROOF_QUOTE_ENABLED?.trim() === "true" && !proofQuoteWritten()) problems.push("MARKETING_PROOF_QUOTE_ENABLED is true but the quote is empty (PROOF_QUOTE in lib/marketing/site.ts needs the client's words, name, role and company, with their consent).");
  if (env.MARKETING_GUARANTEE_ENABLED?.trim() === "true" && !guaranteeWritten()) problems.push("MARKETING_GUARANTEE_ENABLED is true but no guarantee has been written (GUARANTEE_TEXT in lib/marketing/site.ts).");
  problems.push(...leadAlertConfig(env).problems);
  if ((env.MARKETING_LEAD_SECRET?.trim().length ?? 0) < 32) problems.push("MARKETING_LEAD_SECRET must be at least 32 random characters (it signs the form and hashes IP addresses).");
  let site: URL | null = null;
  try {
    site = new URL(env.NEXT_PUBLIC_SITE_URL?.trim() ?? "");
  } catch {
    site = null;
  }
  if (!site || site.protocol !== "https:" || site.pathname !== "/" || site.search || site.hash) {
    problems.push("NEXT_PUBLIC_SITE_URL must be the marketing site's https address with no path (for example https://www.example.co.uk).");
  }
  return problems;
}

/** Every double-bracket placeholder left in the marketing site's source files, as "file: placeholder". */
export function placeholdersIn(files: { path: string; text: string }[]): string[] {
  const found: string[] = [];
  for (const f of files) for (const m of new Set(f.text.match(PLACEHOLDER) ?? [])) found.push(`${f.path}: ${m}`);
  return found;
}

/** The build check for production: placeholders, the privacy policy's draft marker, and the settings above. */
export function productionMarketingProblems(env: Env, files: { path: string; text: string }[]): string[] {
  const problems = marketingEnvProblems(env);
  const placeholders = placeholdersIn(files);
  if (placeholders.length) problems.push(`Placeholders still in the marketing site (fill them in before production):\n      ${placeholders.join("\n      ")}`);
  if (PRIVACY_DRAFT) problems.push("The privacy policy is still marked as a draft (PRIVACY_DRAFT in lib/marketing/privacy.ts). Review it, fill its placeholders, then set it to false.");
  return problems;
}

/** What is still draft, in plain words, for the notice on staging's marketing pages (after "Staging, draft content, unreleased claims."). */
export function draftNotes(env: Env = process.env): string[] {
  const notes: string[] = [];
  if (Object.values(PLACEHOLDERS).some((v) => v.includes("[["))) notes.push("company details are placeholders");
  if (PRIVACY_DRAFT) notes.push("the privacy policy is a draft");
  const unset = MARKETING_FLAGS.filter((f) => !["true", "false"].includes(env[f]?.trim() ?? ""));
  if (unset.length) notes.push(`not yet decided: ${unset.join(", ")}`);
  if ((env.MARKETING_LEAD_SECRET?.trim().length ?? 0) < 32) notes.push("the walkthrough form cannot send (MARKETING_LEAD_SECRET is not set)");
  if (env.MARKETING_PROOF_QUOTE_ENABLED?.trim() === "true" && !proofQuoteWritten()) notes.push("the proof quote is switched on but empty");
  if (env.MARKETING_GUARANTEE_ENABLED?.trim() === "true" && !guaranteeWritten()) notes.push("the guarantee is switched on but not written");
  return notes;
}

/** Search engines may index the marketing pages only in production, once published. Staging never. */
export function indexable(env: Env = process.env): boolean {
  return env.MARKETING_PUBLISHED === "true" && env.CLEARPOST_ENV?.trim() !== "staging";
}

/** Whether to show the "staging, draft content" notice. */
export function isStaging(env: Env = process.env): boolean {
  return env.CLEARPOST_ENV?.trim() === "staging";
}
