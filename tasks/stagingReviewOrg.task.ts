/*
  npm run staging:review-org  (see docs/runbook.md, "Review test organisation")

  For the end-to-end review: a second, fake organisation on STAGING with sample invoices and four test accounts,
  one per role (admin, approver, viewer, budget holder), each with a random password and two-step verification
  already set up. It exists so the review can test each role and check that one organisation never sees
  another's data. Nothing is sent to Xero or by email, and no AI is called.

  Set in your own terminal (never in a file in the repository):
    REVIEW_SUPABASE_URL               https://<staging ref>.supabase.co
    REVIEW_SUPABASE_SERVICE_ROLE_KEY  the staging service role key
    REVIEW_SUPABASE_ANON_KEY          the staging anon (publishable) key, to set up two-step verification
    REVIEW_CONFIRM_REF                the staging ref again, so the target is typed twice
  Only the staging project (or the local stack) is accepted.

  The passwords and two-step keys are written to test-accounts/staging-review.local.json (git-ignored; never
  committed or printed). Accounts payable is granted to it explicitly (operator_set_entitlement). Remove it all
  afterwards with npm run ops:offboard (slug review-test-org, deleting users).
*/
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { seedDemo } from "@/modules/demo/seed";
import { totp } from "@/e2e/support/totp";

const STAGING_REF = "zfukmtoppprixqomkshj";
const SLUG = "review-test-org";
const NAME = "Review Test Ltd (fake)";
const ACCOUNTS = [
  { role: "admin", email: "clearpost.review.admin@example.com", name: "Rowan Admin (test)" },
  { role: "approver", email: "clearpost.review.approver@example.com", name: "Avery Approver (test)" },
  { role: "viewer", email: "clearpost.review.viewer@example.com", name: "Vic Viewer (test)" },
  { role: "budget_holder", email: "clearpost.review.budget@example.com", name: "Bea Budget (test)" },
] as const;

it("creates the review test organisation and its four accounts", async () => {
  const url = process.env.REVIEW_SUPABASE_URL?.trim() ?? "";
  const key = process.env.REVIEW_SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const anon = process.env.REVIEW_SUPABASE_ANON_KEY?.trim() ?? "";
  if (!url || !key || !anon) throw new Error("Set REVIEW_SUPABASE_URL, REVIEW_SUPABASE_SERVICE_ROLE_KEY and REVIEW_SUPABASE_ANON_KEY in this terminal first.");
  const ref = url.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/)?.[1] ?? (url.startsWith("http://127.0.0.1") ? "local" : null);
  if (ref !== STAGING_REF && ref !== "local") throw new Error("REVIEW_SUPABASE_URL must be the staging project (or the local stack). Nothing was changed.");
  if (process.env.REVIEW_CONFIRM_REF?.trim() !== ref) throw new Error(`To confirm the target, set REVIEW_CONFIRM_REF to ${ref === "local" ? "local" : "the staging ref"} as well.`);
  const out = process.env.REVIEW_OUT?.trim() || join(process.cwd(), "test-accounts", "staging-review.local.json");

  const service = createClient(url, key, { auth: { persistSession: false } });

  // Refuse before changing anything if any of it already exists.
  const { data: existing } = await service.from("tenants").select("id").eq("slug", SLUG).maybeSingle();
  if (existing) throw new Error(`The organisation "${SLUG}" already exists. Remove it first (npm run ops:offboard). Nothing was changed.`);
  const { data: list, error: listErr } = await service.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listErr) throw new Error("Could not list users.");
  const taken = ACCOUNTS.filter((a) => list.users.some((u) => u.email?.toLowerCase() === a.email));
  if (taken.length) throw new Error(`These test accounts already exist: ${taken.map((a) => a.email).join(", ")}. Nothing was changed.`);

  // The accounts: a random password each, then two-step verification set up as the person would.
  const saved: { role: string; email: string; name: string; password: string; totpSecret: string }[] = [];
  for (const a of ACCOUNTS) {
    const password = randomBytes(18).toString("base64url");
    const { error } = await service.auth.admin.createUser({ email: a.email, password, email_confirm: true, user_metadata: { full_name: a.name } });
    if (error) throw new Error(`Could not create ${a.email} (${error.code ?? error.status ?? "unknown"}).`);
    const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
    const signIn = await client.auth.signInWithPassword({ email: a.email, password });
    if (signIn.error) throw new Error(`Could not sign in as ${a.email} to set up two-step verification.`);
    const enrol = await client.auth.mfa.enroll({ factorType: "totp", friendlyName: "Review test" });
    if (enrol.error || !enrol.data) throw new Error(`Could not set up two-step verification for ${a.email}.`);
    const secret = enrol.data.totp.secret;
    const verify = await client.auth.mfa.challengeAndVerify({ factorId: enrol.data.id, code: totp(secret) });
    if (verify.error) throw new Error(`Could not confirm two-step verification for ${a.email}.`);
    await client.auth.signOut();
    saved.push({ role: a.role, email: a.email, name: a.name, password, totpSecret: secret });
    console.log(`Created ${a.email} (${a.role}) with two-step verification.`);
  }

  // The organisation, with sample invoices and the admin; then the other three members.
  const admin = ACCOUNTS[0];
  // seedDemo grants accounts payable explicitly (operator_set_entitlement, audited); nothing is granted by default.
  const result = await seedDemo(service, { adminEmail: admin.email, slug: SLUG, name: NAME, operator: "npm run staging:review-org", log: (s) => console.log(s) });
  const ids = new Map(saved.map((s) => [s.email, ""]));
  const { data: again } = await service.auth.admin.listUsers({ page: 1, perPage: 1000 });
  for (const u of again?.users ?? []) if (u.email && ids.has(u.email)) ids.set(u.email, u.id);
  for (const a of ACCOUNTS.slice(1)) {
    const { error } = await service.from("memberships").insert({ user_id: ids.get(a.email), tenant_id: result.tenantId, role: a.role });
    if (error) throw new Error(`Could not add ${a.email} to the organisation (database code ${error.code ?? "unknown"}).`);
  }

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ environment: ref === "local" ? "local" : "staging", organisation: { name: NAME, slug: SLUG, id: result.tenantId }, accounts: saved }, null, 2), { mode: 0o600 });
  console.log(`Done: ${NAME} with ${result.invoices} sample invoices and four accounts. Passwords and two-step keys are in ${out} (not printed).`);
  expect(saved).toHaveLength(4);
}, 600_000);
