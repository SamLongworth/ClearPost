/*
  Integration test, review Tier 1 findings 1 and 2: the "needs a password" flag cannot be set by the person
  themselves, so a stolen session cannot change a password without the current one; and a reset works for
  someone who already has two-step verification. LOCAL Supabase only.
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { completeFirstPassword, markNeedsPassword, needsPassword } from "@/lib/auth/firstPassword";
import { totp } from "@/e2e/support/totp";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });
const client = () => createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function newUser(withTwoStep: boolean) {
  const email = `firstpw-${randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${randomUUID()}`;
  const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true });
  expect(error).toBeNull();
  const c = client();
  expect((await c.auth.signInWithPassword({ email, password })).error).toBeNull();
  if (withTwoStep) {
    const enrol = await c.auth.mfa.enroll({ factorType: "totp" });
    expect((await c.auth.mfa.challengeAndVerify({ factorId: enrol.data!.id, code: totp(enrol.data!.totp.secret) })).error).toBeNull();
  }
  return { id: data.user!.id, email, password, c };
}
const fresh = async (id: string) => (await service.auth.admin.getUserById(id)).data.user!;

describe("setting a password without the current one", () => {
  it("a signed-in person cannot mark themselves as needing a password (their own user data does not count)", async () => {
    const u = await newUser(false);
    expect((await u.c.auth.updateUser({ data: { needs_password: true } })).error).toBeNull();
    const me = await fresh(u.id);
    expect(me.user_metadata.needs_password).toBe(true); // they can write their own user data...
    expect(needsPassword(me)).toBe(false); // ...but the check reads only the server's flag
    expect(await completeFirstPassword(service, me, "a-new-password-123")).toMatchObject({ error: expect.stringContaining("only for setting your password") });
    // The original password still works; the new one does not.
    expect((await client().auth.signInWithPassword({ email: u.email, password: u.password })).error).toBeNull();
    expect((await client().auth.signInWithPassword({ email: u.email, password: "a-new-password-123" })).error).not.toBeNull();
  });

  it("the server's flag is set by the reset and cleared once the password is chosen", async () => {
    const u = await newUser(false);
    await markNeedsPassword(service, u.id, true);
    expect(needsPassword(await fresh(u.id))).toBe(true);
    expect(await completeFirstPassword(service, await fresh(u.id), "a-new-password-456")).toEqual({ ok: true });
    expect(needsPassword(await fresh(u.id))).toBe(false);
    expect((await client().auth.signInWithPassword({ email: u.email, password: "a-new-password-456" })).error).toBeNull();
    // Used once: a second attempt is refused.
    expect(await completeFirstPassword(service, await fresh(u.id), "another-password-789")).toHaveProperty("error");
  });

  it("refuses when the sign-in from the link was more than two hours ago", async () => {
    const u = await newUser(false);
    await markNeedsPassword(service, u.id, true);
    const later = Date.now() + 3 * 3_600_000;
    expect(await completeFirstPassword(service, await fresh(u.id), "a-new-password-000", later)).toHaveProperty("error");
  });
});

describe("a reset for someone with two-step verification", () => {
  it("works from the reset link's session, before the second factor (the server sets the password)", async () => {
    const u = await newUser(true);
    // The reset link, as acceptInvitation uses it: a recovery link verified in a fresh session (aal1).
    const { data: link, error } = await service.auth.admin.generateLink({ type: "recovery", email: u.email });
    expect(error).toBeNull();
    const c = client();
    const verified = await c.auth.verifyOtp({ type: "recovery", token_hash: link.properties!.hashed_token });
    expect(verified.error).toBeNull();
    expect((await c.auth.mfa.getAuthenticatorAssuranceLevel()).data?.currentLevel).toBe("aal1");
    // The person's own session may not change the password here (Supabase wants the second factor first)...
    const direct = await c.auth.updateUser({ password: "should-not-work-1234" });
    // ...so the app does it through the server, after its own checks.
    await markNeedsPassword(service, u.id, true);
    expect(await completeFirstPassword(service, await fresh(u.id), "after-reset-password-1")).toEqual({ ok: true });
    expect((await client().auth.signInWithPassword({ email: u.email, password: "after-reset-password-1" })).error).toBeNull();
    // Record what Supabase did with the direct attempt, for the review document.
    console.log(`direct password change from an aal1 session with two-step verification: ${direct.error ? `refused (${direct.error.code ?? direct.error.message})` : "accepted"}`);
  });
});
