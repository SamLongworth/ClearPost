import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isAdmin } from "@/lib/auth/roles";
import { shortName } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { requireModule } from "@/lib/tenancy/entitlements";
import { BudgetHolderRow, DepartmentRow } from "@/modules/approvals/components/BudgetHolderAdmin";
import { InviteBudgetHolderForm } from "@/modules/approvals/components/InviteBudgetHolderForm";

// Its server actions start a worker afterwards; see lib/jobs/durations.ts, ACTION_MAX_DURATION_S.
export const maxDuration = 300;

export const metadata: Metadata = { title: "Budget holders" };

type Holder = { user_id: string; full_name: string; departments: { id: string; name: string }[] };

/** Admins: invite, move and remove budget holders, and rename departments (labels only). */
export default async function BudgetHoldersPage() {
  const ctx = await requireModule("ap");
  if (!isAdmin(ctx.role)) notFound();
  const supabase = await createClient();
  const [{ data }, { data: depts }, { data: members }] = await Promise.all([
    supabase.rpc("tenant_budget_holders", { p_tenant: ctx.tenant.id }),
    supabase.from("departments").select("id, name").eq("tenant_id", ctx.tenant.id).order("name"),
    supabase.from("department_members").select("department_id").eq("tenant_id", ctx.tenant.id),
  ]);
  const holders = (data ?? []) as Holder[];
  const count = new Map<string, number>();
  for (const m of members ?? []) count.set(m.department_id as string, (count.get(m.department_id as string) ?? 0) + 1);

  return (
    <div className="flex flex-col gap-5 px-8 py-6">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Budget holders</h1>
        <p className="m-0 text-muted">People outside the accounts team who approve invoices for their department. They see only invoices sent to them, in a separate portal.</p>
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
              <BudgetHolderRow key={h.user_id} userId={h.user_id} name={shortName(h.full_name)} department={h.departments.map((d) => d.name).join(", ")} />
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Departments" className="rounded-panel border border-line bg-surface">
        <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Departments</h2>
        <p className="m-0 border-b border-divider px-4 py-2 text-[12px] text-muted">
          Departments are labels shown on requests. Renaming one changes the label only: who can see what does not change.
        </p>
        {(depts ?? []).length === 0 ? (
          <p className="m-0 px-4 py-3 text-muted">None yet. A department is created when you invite someone to it.</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {(depts ?? []).map((d) => (
              <DepartmentRow key={d.id as string} id={d.id as string} name={d.name as string} members={count.get(d.id as string) ?? 0} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
