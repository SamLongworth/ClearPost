import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FirstPasswordForm } from "@/components/auth/InvitationForms";
import { Panel } from "@/components/ui/Panel";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Set your password" };

/** After accepting an invitation: set a password, then two-step verification. Only while one is needed. */
export default async function WelcomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if ((user.user_metadata as { needs_password?: unknown } | null)?.needs_password !== true) redirect("/");
  return (
    <Panel label="Set your password" className="p-6">
      <h1 className="m-0 mb-1 text-[22px] font-semibold tracking-[-0.015em]">Set your password</h1>
      <p className="mb-4 mt-1 text-muted">You will use it with your email address to sign in. Next you will set up two-step verification.</p>
      <FirstPasswordForm />
    </Panel>
  );
}
