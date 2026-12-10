import type { Metadata } from "next";
import { signOut } from "@/app/(auth)/actions";
import { Brand } from "@/components/shell/Brand";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { contactEmail } from "@/lib/tenancy/modules";

export const metadata: Metadata = { title: "No modules" };

/**
 * For someone whose organisation has no Clearpost module switched on (none granted, suspended or ended). Static on
 * purpose: it reads nothing, so it can never loop with the shell or the portal, and it reveals nothing.
 */
export default function NoModulesPage() {
  const email = contactEmail();
  return (
    <div className="flex min-h-screen flex-col items-center gap-6 px-4 pt-24">
      <Brand height={28} />
      <Panel label="No modules" className="w-full max-w-[420px] p-6">
        <h1 className="m-0 mb-1 text-[22px] font-semibold tracking-[-0.015em]">No modules switched on</h1>
        <p className="mb-4 mt-1 text-muted">
          Your organisation does not have any Clearpost modules switched on at the moment, so there is nothing to show. Your data has not been deleted.
        </p>
        <p className="mb-4 mt-0 text-muted">
          {email ? (
            <>
              To switch a module on, email <a href={`mailto:${email}`}>{email}</a>.
            </>
          ) : (
            "To switch a module on, contact your Clearpost account manager."
          )}
        </p>
        <form action={signOut}>
          <Button type="submit">Sign out</Button>
        </form>
      </Panel>
    </div>
  );
}
