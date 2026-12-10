import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "@/components/auth/InvitationForms";
import { Panel } from "@/components/ui/Panel";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPage() {
  return (
    <Panel label="Reset your password" className="p-6">
      <h1 className="m-0 mb-1 text-[22px] font-semibold tracking-[-0.015em]">Reset your password</h1>
      <p className="mb-4 mt-1 text-muted">Enter the email address you sign in with. You will still need your authenticator app afterwards.</p>
      <ForgotPasswordForm />
      <p className="m-0 mt-4 text-[13px]">
        <Link href="/login">Back to sign in</Link>
      </p>
    </Panel>
  );
}
