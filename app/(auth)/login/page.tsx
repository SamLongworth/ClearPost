import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/LoginForm";
import Link from "next/link";
import { Panel } from "@/components/ui/Panel";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <Panel label="Sign in" className="p-6">
      <h1 className="m-0 mb-4 text-[22px] font-semibold tracking-[-0.015em]">Sign in</h1>
      <LoginForm />
      <p className="m-0 mt-4 text-[13px]">
        <Link href="/forgot">Forgot your password?</Link>
      </p>
    </Panel>
  );
}
