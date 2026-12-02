import type { Metadata } from "next";
import { signOut } from "@/app/(auth)/actions";
import { Brand } from "@/components/shell/Brand";
import { Button } from "@/components/ui/Button";
import { getPortalContext } from "@/lib/tenancy/portalContext";

export const metadata: Metadata = { title: { default: "Invoice approvals", template: "%s | Invoice approvals" } };

/** The department approver portal: no AP navigation, no sidebar, one column that works on a phone. */
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getPortalContext();
  return (
    <div className="min-h-screen bg-page">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-[760px] items-center gap-3 px-4 py-3">
          <Brand />
          <span className="hidden text-muted sm:inline">Invoice approvals</span>
          <span className="ml-auto min-w-0 truncate text-[12px] text-muted">{ctx.tenant.name}</span>
          <form action={signOut}>
            <Button type="submit" size="sm">
              Sign out
            </Button>
          </form>
        </div>
      </header>
      <main className="mx-auto flex max-w-[760px] flex-col gap-4 px-4 py-5">{children}</main>
    </div>
  );
}
