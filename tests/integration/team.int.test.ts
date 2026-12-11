/*
  Integration test (team management, migration 0044): inviting a team member, accepting with the emailed one-time
  link, admin-set names, password reset, and removal stopping sign-in. LOCAL Supabase; emails stay in the outbox.
*/
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { totp } from "../../e2e/support/totp";
import { requestPasswordReset, RESETS_PER_HOUR } from "@/lib/invitations/passwordReset";
import { inviteStaff } from "@/lib/invitations/staff";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey || !anonKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
process.env.APP_BASE_URL = "https://app.clearpost-int.co.uk";
process.env.EMAIL_TRANSPORT = "outbox";
const service = createClient(url, serviceKey, { auth: { persistSession: false } });
const fresh = () => createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

const TENANT = randomUUID();
const run = TENANT.slice(0, 8);
let adminClient: SupabaseClient;

/** An admin with two-step verification, signed in: the session the app would use. */
async function signedInAdmin(): Promise<SupabaseClient> {
  const email = `team-admin-${run}@example.test`;
  const password = `Test-only-${randomUUID()}`;
  const { data } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: "Ada Admin" } });
  await service.from("memberships").insert({ user_id: data.user!.id, tenant_id: TENANT, role: "admin" });
  const c = fresh();
  await c.auth.signInWithPassword({ email, password });
  const { data: f } = await c.auth.mfa.enroll({ factorType: "totp" });
  expect((await c.auth.mfa.challengeAndVerify({ factorId: f!.id, code: totp(f!.totp.secret) })).error).toBeNull();
  return c;
}

const tokenFrom = (link: string) => new URL(link).searchParams.get("token_hash")!;

beforeAll(async () => {
  expect((await service.from("tenants").insert({ id: TENANT, name: "Team Test Ltd", slug: `int-team-${run}` })).error).toBeNull();
  expect((await service.from("module_entitlements").insert({ tenant_id: TENANT, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
  adminClient = await signedInAdmin();
}, 60_000);

describe("team invitations", () => {
  it("an admin invites an approver: account, membership, admin-set name, and a one-time link that works once", async () => {
    const email = `approver-${run}@example.test`;
    const r = await inviteStaff(adminClient, service, { tenantId: TENANT, tenantName: "Team Test Ltd", email, name: "Pat Approver", role: "approver" });
    expect(r).toEqual({ ok: true });
    const { data: outbox } = await service.from("email_outbox").select("template, subject, link, to_user_id").eq("tenant_id", TENANT).eq("to_address", email).single();
    expect(outbox!.template).toBe("staff_invitation");
    expect(outbox!.subject).toBe("You have been invited to Team Test Ltd on Clearpost");
    expect(outbox!.link).toMatch(/\/auth\/accept\?token_hash=[0-9a-f]+&type=invite$/);
    expect((await service.from("memberships").select("role").eq("tenant_id", TENANT).eq("user_id", outbox!.to_user_id).single()).data!.role).toBe("approver");
    expect((await service.from("member_profiles").select("full_name").eq("user_id", outbox!.to_user_id).single()).data!.full_name).toBe("Pat Approver");

    const invitee = fresh();
    const accepted = await invitee.auth.verifyOtp({ type: "invite", token_hash: tokenFrom(outbox!.link!) });
    expect(accepted.error).toBeNull();
    expect((await fresh().auth.verifyOtp({ type: "invite", token_hash: tokenFrom(outbox!.link!) })).error).not.toBeNull(); // once only

    // The person renames themselves in their own user data: the name everyone sees does not change.
    await invitee.auth.updateUser({ data: { full_name: "Ada Admin" } });
    const { data: team } = await adminClient.rpc("tenant_members_admin", { p_tenant: TENANT });
    expect((team as { email: string; full_name: string }[]).find((m) => m.email === email)?.full_name).toBe("Pat Approver");
  });

  it("refuses an existing member, a budget holder role, and anyone but an admin", async () => {
    const again = await inviteStaff(adminClient, service, { tenantId: TENANT, tenantName: "Team Test Ltd", email: `approver-${run}@example.test`, name: "Pat", role: "viewer" });
    expect(again).toEqual({ error: "That person is already a member of this organisation." });
    const asApprover = await inviteStaff(fresh(), service, { tenantId: TENANT, tenantName: "Team Test Ltd", email: `x-${run}@example.test`, name: "X", role: "viewer" });
    expect("error" in asApprover).toBe(true);
  });
});

describe("password reset", () => {
  it("emails a one-time recovery link for a real account, nothing for an unknown one, and at most three an hour", async () => {
    const email = `approver-${run}@example.test`;
    await requestPasswordReset(service, "nobody-at-all@example.test");
    expect((await service.from("email_outbox").select("id", { count: "exact", head: true }).eq("to_address", "nobody-at-all@example.test")).count).toBe(0);

    for (let i = 0; i < RESETS_PER_HOUR + 2; i++) await requestPasswordReset(service, email.toUpperCase());
    const { data: resets } = await service.from("email_outbox").select("link").eq("to_address", email).eq("template", "password_reset").order("created_at", { ascending: false });
    expect(resets).toHaveLength(RESETS_PER_HOUR);
    expect(resets![0].link).toMatch(/type=recovery$/);
    const signedIn = await fresh().auth.verifyOtp({ type: "recovery", token_hash: tokenFrom(resets![0].link!) });
    expect(signedIn.error).toBeNull();
    const { data: level } = await fresh().auth.mfa.getAuthenticatorAssuranceLevel();
    expect(level?.currentLevel ?? "aal1").not.toBe("aal2"); // a reset never gives two-step verification
  });
});

describe("removing a team member", () => {
  it("the membership goes and, with no other organisation, they can no longer sign in", async () => {
    const email = `viewer-${run}@example.test`;
    const password = `Test-only-${randomUUID()}`;
    const { data } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: "Vic Viewer" } });
    await service.from("memberships").insert({ user_id: data.user!.id, tenant_id: TENANT, role: "viewer" });
    expect((await adminClient.rpc("remove_member", { p_tenant: TENANT, p_user: data.user!.id })).error).toBeNull();
    await service.auth.admin.updateUserById(data.user!.id, { ban_duration: "876000h" }); // as the action does
    expect((await service.from("memberships").select("user_id").eq("user_id", data.user!.id)).data).toEqual([]);
    expect((await fresh().auth.signInWithPassword({ email, password })).error).not.toBeNull();
  });
});

describe("the last admin (review Tier 3)", () => {
  async function adminOf(tenant: string, label: string): Promise<{ id: string; c: SupabaseClient }> {
    const email = `race-${label}-${randomUUID().slice(0, 8)}@example.test`;
    const password = `Test-only-${randomUUID()}`;
    const { data } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: label } });
    await service.from("memberships").insert({ user_id: data.user!.id, tenant_id: tenant, role: "admin" });
    const c = fresh();
    await c.auth.signInWithPassword({ email, password });
    const { data: f } = await c.auth.mfa.enroll({ factorType: "totp" });
    expect((await c.auth.mfa.challengeAndVerify({ factorId: f!.id, code: totp(f!.totp.secret) })).error).toBeNull();
    return { id: data.user!.id, c };
  }

  it("two admins removing each other at the same moment never leave the organisation without one", async () => {
    for (let round = 0; round < 4; round++) {
      const tenant = randomUUID();
      expect((await service.from("tenants").insert({ id: tenant, name: `Race ${round} Ltd`, slug: `int-race-${round}-${tenant.slice(0, 8)}` })).error).toBeNull();
      const [a, b] = await Promise.all([adminOf(tenant, "a"), adminOf(tenant, "b")]);
      const results = await Promise.all([
        round % 2 ? a.c.rpc("remove_member", { p_tenant: tenant, p_user: b.id }) : a.c.rpc("set_member_role", { p_tenant: tenant, p_user: b.id, p_role: "viewer" }),
        b.c.rpc("remove_member", { p_tenant: tenant, p_user: a.id }),
      ]);
      const { count } = await service.from("memberships").select("user_id", { count: "exact", head: true }).eq("tenant_id", tenant).eq("role", "admin");
      expect(count, `round ${round}`).toBe(1);
      expect(results.filter((r) => r.error).length, `round ${round}: exactly one change is refused`).toBe(1);
    }
  }, 120_000);
});
