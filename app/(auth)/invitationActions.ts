"use server";

import { redirect } from "next/navigation";
import { completeFirstPassword, markNeedsPassword } from "@/lib/auth/firstPassword";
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
  if (type === "recovery") await markNeedsPassword(service, data.user.id, true);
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
  // Only straight after accepting an invitation or a reset link, as the server recorded (app_metadata, which the
  // person cannot write): never a way to change an existing password without the current one (lib/auth/firstPassword.ts).
  const result = await completeFirstPassword(createServiceClient(), auth.user, password);
  if ("error" in result) return { error: result.error };
  // A password set through the admin API ends the person's sessions, this one included: sign them in again with
  // the password they just chose (two-step verification follows at /mfa, as before).
  const { error: signInError } = await supabase.auth.signInWithPassword({ email: auth.user.email ?? "", password });
  if (signInError) redirect("/login");
  redirect("/mfa");
}
