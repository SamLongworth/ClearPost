import { ContextBar } from "@/components/shell/ContextBar";
import { TopBar } from "@/components/shell/TopBar";
import { getShellContext } from "@/lib/tenancy/context";

export default async function ShellLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getShellContext();
  return (
    <div className="flex min-h-screen flex-col">
      <TopBar userName={ctx.user.name} sample={ctx.tenant.isSample} modules={ctx.modules} />
      <ContextBar entityName={ctx.xero?.orgName ?? ctx.tenant.name} xero={ctx.xero} aal2={ctx.aal2} />
      <main className="flex min-w-0 flex-col">{children}</main>
    </div>
  );
}
