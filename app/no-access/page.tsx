import type { Metadata } from "next";
import { signOut } from "@/app/(auth)/actions";
import { Brand } from "@/components/shell/Brand";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";

export const metadata: Metadata = { title: "No access" };

export default function NoAccessPage() {
  return (
    <div className="flex min-h-screen flex-col items-center gap-6 px-4 pt-24">
      <Brand height={28} />
      <Panel label="No access" className="w-full max-w-[380px] p-6">
        <h1 className="m-0 mb-1 text-[22px] font-semibold tracking-[-0.015em]">No organisation found</h1>
        <p className="mb-4 mt-1 text-muted">
          Your account is not linked to an organisation yet. Ask your Clearpost contact to add you.
        </p>
        <form action={signOut}>
          <Button type="submit">Sign out</Button>
        </form>
      </Panel>
    </div>
  );
}
