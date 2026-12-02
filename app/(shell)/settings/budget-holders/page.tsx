import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isAdmin } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";
import { getShellContext } from "@/lib/tenancy/context";
import { InviteBudgetHolderForm } from "@/modules/approvals/components/InviteBudgetHolderForm";

export const metadata: Metadata = { title: "Budget holders" };

type Holder = { user_id: string; full_name: string; departments: { id: string; name: string }[] };

/** Admins: invite budget holders (removing them and managing departments come next, stage 4). */
export default async function BudgetHoldersPage() {
  const ctx = await getShellContext();
  if (!isAdmin(ctx.role)) notFound();
  const { data } = await (await createClient()).rpc("tenant_budget_holders", { p_tenant: ctx.tenant.id });
  const holders = (data ?? []) as Holder[];

  return (
    <div className="flex flex-col gap-5 px-8 py-6">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Budget holders</h1>
        <p className="m-0 text-muted">People outside the accounts team who approve invoices for their department. They see only invoices sent to them.</p>
      </div>
      <section aria-label="Invite a budget holder" className="rounded-panel border border-line bg-surface p-4">
        <h2 className="m-0 mb-3 text-[13px] font-semibold">Invite a budget holder</h2>
        <InviteBudgetHolderForm />
      </section>
      <section aria-label="Current budget holders" className="rounded-panel border border-line bg-surface">
        <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Budget holders</h2>
        {holders.length === 0 ? (
          <p className="m-0 px-4 py-3 text-muted">None yet.</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {holders.map((h) => (
              <li key={h.user_id} className="flex flex-wrap justify-between gap-2 border-t border-divider px-4 py-2 first:border-t-0">
                <span className="font-medium">{h.full_name}</span>
                <span className="text-muted">{h.departments.map((d) => d.name).join(", ") || "No department"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
