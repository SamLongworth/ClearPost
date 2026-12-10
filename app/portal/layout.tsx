import type { Metadata } from "next";
import { signOut } from "@/app/(auth)/actions";
import { Brand } from "@/components/shell/Brand";
import { getPortalContext } from "@/lib/tenancy/portalContext";

export const metadata: Metadata = { title: { default: "Invoice approvals", template: "%s | Invoice approvals" } };

/**
 * The department approver portal: the same black frame as the app, with no AP navigation and no sidebar.
 * Each page sets its own width (the request list is one narrow column; an invoice has a band and two columns).
 */
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getPortalContext();
  return (
    <div className="min-h-screen bg-page">
      <header className="bg-frame text-on-frame">
        <div className="mx-auto flex h-(--h-topbar) max-w-[1200px] items-center gap-3 px-4 sm:px-8">
          <Brand tone="dark" />
          <span className="hidden text-on-frame-muted sm:inline">Invoice approvals</span>
          <span className="ml-auto min-w-0 truncate text-[12px] text-on-frame-muted">{ctx.tenant.name}</span>
          <form action={signOut}>
            <button
              type="submit"
              className="inline-flex h-(--h-button-sm) cursor-pointer items-center whitespace-nowrap rounded-control border border-frame-line bg-transparent px-3 font-medium text-on-frame hover:bg-frame-hover"
            >
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main>{children}</main>
    </div>
  );
}
