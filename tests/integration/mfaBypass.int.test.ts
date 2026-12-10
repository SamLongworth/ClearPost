/*
  Security review (2026-12-09): someone who has only an account's password (a session without the second step)
  must not be able to add their own authenticator, remove the real one, or reach anything two-step protected.
  Run against the LOCAL Supabase auth server, which is the same software as production.
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { totp } from "../../e2e/support/totp";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey || !anonKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
const fresh = () => createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

describe("two-step verification cannot be bypassed with the password alone", () => {
  it("a password-only session cannot enrol a new authenticator or remove the real one", async () => {
    const email = `mfa-${randomUUID().slice(0, 8)}@example.test`;
    const password = `Test-only-${randomUUID()}`;
    expect((await admin.auth.admin.createUser({ email, password, email_confirm: true })).error).toBeNull();

    // The real owner enrols and verifies an authenticator.
    const owner = fresh();
    expect((await owner.auth.signInWithPassword({ email, password })).error).toBeNull();
    const { data: enrolled, error: enrolError } = await owner.auth.mfa.enroll({ factorType: "totp", friendlyName: "Owner's phone" });
    expect(enrolError).toBeNull();
    const verify = await owner.auth.mfa.challengeAndVerify({ factorId: enrolled!.id, code: totp(enrolled!.totp.secret) });
    expect(verify.error).toBeNull();

    // Someone else, with only the password.
    const thief = fresh();
    expect((await thief.auth.signInWithPassword({ email, password })).error).toBeNull();
    const { data: level } = await thief.auth.mfa.getAuthenticatorAssuranceLevel();
    expect(level?.currentLevel).toBe("aal1");
    expect(level?.nextLevel).toBe("aal2");

    const theirs = await thief.auth.mfa.enroll({ factorType: "totp", friendlyName: "Thief's phone" });
    expect(theirs.error, "enrolling a second authenticator without the first must be refused").not.toBeNull();
    const removed = await thief.auth.mfa.unenroll({ factorId: enrolled!.id });
    expect(removed.error, "removing the owner's authenticator without it must be refused").not.toBeNull();
    const { data: factors } = await admin.auth.admin.mfa.listFactors({ userId: (await thief.auth.getUser()).data.user!.id });
    expect(factors?.factors.filter((f) => f.status === "verified").map((f) => f.id)).toEqual([enrolled!.id]);
  });
});
