import type { SupabaseClient, User } from "@supabase/supabase-js";

/*
  "Needs a password": set when someone is invited or asks for a password reset, cleared when they choose one
  (security review, Tier 1 findings 1 and 2, 10 December 2026).

  - The flag lives in app_metadata, which only the server (service role) can write. user_metadata is writable by
    the person themselves (updateUser({ data })), so a stolen session could set the flag there and pass the check.
  - The password is set through the admin API after our own checks (the flag, and a sign-in within the last two
    hours from the invitation or reset link). The person's own session never changes a password, so Supabase's
    "secure password change" setting can stay on, and a reset works for people who already have two-step
    verification (Supabase refuses a password change from a session that has not done its second factor).
  - Setting a password through the admin API ends every session of that person; the caller signs them in again
    with the new password (app/(auth)/invitationActions.ts, setFirstPassword).
*/

export const FIRST_PASSWORD_WINDOW_MS = 2 * 3_600_000;

type AppMeta = Record<string, unknown>;
const appMeta = (u: Pick<User, "app_metadata"> | null | undefined): AppMeta => (u?.app_metadata ?? {}) as AppMeta;

/** True only when the server marked this account as waiting for a password. */
export function needsPassword(user: Pick<User, "app_metadata"> | null | undefined): boolean {
  return appMeta(user).needs_password === true;
}

/** Marks or clears the flag (service role). Keeps the rest of app_metadata. */
export async function markNeedsPassword(service: SupabaseClient, userId: string, value: boolean): Promise<void> {
  const { data, error } = await service.auth.admin.getUserById(userId);
  if (error || !data.user) throw new Error("Could not load the account.");
  const { error: upErr } = await service.auth.admin.updateUserById(userId, { app_metadata: { ...appMeta(data.user), needs_password: value } });
  if (upErr) throw new Error("Could not update the account.");
}

export type FirstPasswordResult = { ok: true } | { error: string };

/** Sets the password of someone the server marked as needing one, who signed in from their link recently. */
export async function completeFirstPassword(service: SupabaseClient, user: Pick<User, "id" | "app_metadata" | "last_sign_in_at">, password: string, now = Date.now()): Promise<FirstPasswordResult> {
  const lastSignIn = user.last_sign_in_at ? new Date(user.last_sign_in_at).getTime() : 0;
  if (!needsPassword(user) || now - lastSignIn > FIRST_PASSWORD_WINDOW_MS) {
    return { error: "This page is only for setting your password straight after accepting an invitation or a reset link. Sign in again, or ask your administrator." };
  }
  const { error } = await service.auth.admin.updateUserById(user.id, { password, app_metadata: { ...appMeta(user), needs_password: false } });
  if (error) return { error: "Could not set the password. Try a different one." };
  return { ok: true };
}
