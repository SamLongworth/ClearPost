"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type SignInState = { error?: string };

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email address and password." };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  // One message for every failure, so the form never reveals which emails exist.
  if (error) {
    // The screen never says why, but the operator needs to: only Supabase's error code and status are logged
    // (for example invalid_credentials, email_not_confirmed, user_banned, invalid_api_key), never the email,
    // the password or the message text.
    console.error(`sign-in failed: ${error.code ?? "no_code"} (status ${error.status ?? "unknown"})`);
    return { error: "The email address or password is incorrect." };
  }

  redirect("/");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
