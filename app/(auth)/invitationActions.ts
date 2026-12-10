"use server";

import { redirect } from "next/navigation";
import { clearInvitationLinks } from "@/lib/invitations/budgetHolder";
import { requestPasswordReset } from "@/lib/invitations/passwordReset";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

export type FormState = { error?: string };

/**
 * Accepts an invitation: only when the person presses Accept (a POST), never on opening the link, so a mail
 * scanner that opens links cannot use up the one-time token. Signs them in for this session, removes the
 * link from the outbox, and sends them to set a password.
 */
export async function acceptInvitation(_prev: FormState, form: FormData): Promise<FormState> {
  const tokenHash = String(form.get("token_hash") ?? "");
  // magiclink: someone re-added after being removed; recovery: a password reset link.
  const type = form.get("type") === "magiclink" ? "magiclink" : form.get("type") === "recovery" ? "recovery" : "invite";
  if (!/^[0-9a-f]{40,128}$/.test(tokenHash)) return { error: "This invitation link is not valid. Ask your administrator to invite you again." };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error || !data.user) return { error: "This invitation has expired or was already used. Ask your administrator to invite you again." };
  const service = createServiceClient();
  await clearInvitationLinks(service, data.user.id);
  // A reset: they choose a new password next (/welcome); two-step verification still follows at /mfa.
  if (type === "recovery") {
    const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
    await service.auth.admin.updateUserById(data.user.id, { user_metadata: { ...meta, needs_password: true } });
  }
  redirect("/welcome");
}

export type ResetState = { sent?: boolean; error?: string };

/** "Forgot your password?": always the same answer, whether or not the address has an account. */
export async function requestReset(_prev: ResetState, form: FormData): Promise<ResetState> {
  const email = String(form.get("email") ?? "").trim();
  if (!email) return { error: "Enter your email address." };
  try {
    await requestPasswordReset(createServiceClient(), email);
  } catch {
    console.error("password reset: the request could not be processed");
  }
  return { sent: true };
}

/** Sets the password of an invited person (or after a reset), then on to two-step verification. */
export async function setFirstPassword(_prev: FormState, form: FormData): Promise<FormState> {
  const password = String(form.get("password") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  if (password.length < 12) return { error: "Use at least 12 characters." };
  if (password.length > 128) return { error: "Use at most 128 characters." };
  if (password !== confirm) return { error: "The two passwords do not match." };
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  // Only for a first password, straight after accepting an invitation: never a way to change an existing
  // account's password without the current one (security review, 2026-12-09).
  const firstTime = (auth.user.user_metadata as { needs_password?: unknown } | null)?.needs_password === true;
  const lastSignIn = auth.user.last_sign_in_at ? new Date(auth.user.last_sign_in_at).getTime() : 0;
  if (!firstTime || Date.now() - lastSignIn > 2 * 3_600_000) {
    return { error: "This page is only for setting your first password after accepting an invitation. Sign in again, or ask your administrator." };
  }
  const { error } = await supabase.auth.updateUser({ password, data: { needs_password: false } });
  if (error) return { error: "Could not set the password. Try a different one." };
  redirect("/mfa");
}
