import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MfaPanel } from "@/components/auth/MfaPanel";
import { Panel } from "@/components/ui/Panel";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Two-step verification" };

export default async function MfaPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  // An invited person sets a password before two-step verification.
  if ((user.user_metadata as { needs_password?: unknown } | null)?.needs_password === true) redirect("/welcome");
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === "aal2") redirect("/");

  return (
    <Panel label="Two-step verification" className="p-6">
      <h1 className="m-0 mb-1 text-[22px] font-semibold tracking-[-0.015em]">Two-step verification</h1>
      <MfaPanel />
    </Panel>
  );
}
