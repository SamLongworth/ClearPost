import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Chip } from "@/components/ui/Chip";
import { isAdmin } from "@/lib/auth/roles";
import { formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getShellContext } from "@/lib/tenancy/context";
import { InviteMemberForm, MemberControls } from "@/modules/team/TeamForms";

export const metadata: Metadata = { title: "Team" };

type Member = { user_id: string; full_name: string; email: string; role: string; two_step: boolean; invited_pending: boolean; last_sign_in_at: string | null };
const ROLE_LABEL: Record<string, string> = { admin: "Admin", approver: "Approver", viewer: "Viewer" };

/**
 * Admins: the AP team. Invite admins, approvers and viewers; change roles and names; remove people. Names are
 * set here, by admins, never by the person. Budget holders are managed under Budget holders.
 */
export default async function TeamPage() {
  const ctx = await getShellContext();
  if (!isAdmin(ctx.role)) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("tenant_members_admin", { p_tenant: ctx.tenant.id });
  const members = (data ?? []) as Member[];

  return (
    <div className="flex max-w-[1100px] flex-col gap-5 px-8 py-6">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Team</h1>
        <p className="m-0 text-muted">
          Who can use Clearpost for {ctx.tenant.name}. Nobody may approve an invoice they uploaded or coded, so keep at least two people who can approve. Every
          change here is recorded in the activity log.
        </p>
      </div>

      <section aria-label="Invite someone" className="rounded-panel border border-line bg-surface p-4">
        <h2 className="m-0 mb-3 text-[13px] font-semibold">Invite someone</h2>
        <InviteMemberForm />
        <p className="m-0 mt-2 text-[12px] text-muted">They get an email with a one-time link (valid 24 hours), choose a password, and set up two-step verification.</p>
      </section>

      <section aria-label="Team members" className="rounded-panel border border-line bg-surface">
        <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Team members</h2>
        {error ? (
          <p role="alert" className="m-0 px-4 py-3 text-flagged-fg">
            The team could not be loaded. Refresh the page to try again.
          </p>
        ) : (
          <ul className="m-0 list-none p-0">
            {members.map((m) => (
              <li key={m.user_id} className="flex flex-col gap-2 border-t border-divider px-4 py-3 first:border-t-0" data-testid={`member-${m.email}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{m.full_name}</span>
                  <span className="text-[12px] text-muted">{m.email}</span>
                  <Chip tone="neutral">{ROLE_LABEL[m.role] ?? m.role}</Chip>
                  {m.invited_pending ? <Chip tone="review">Invited</Chip> : null}
                  {!m.invited_pending && !m.two_step ? <Chip tone="review">No two-step verification yet</Chip> : null}
                  {m.user_id === ctx.user.id ? <span className="text-[12px] text-muted">(you)</span> : null}
                  <span className="ml-auto text-[12px] tabular-nums text-muted">{m.last_sign_in_at ? `Last signed in ${formatDateTime(m.last_sign_in_at)}` : "Not signed in yet"}</span>
                </div>
                <MemberControls userId={m.user_id} name={m.full_name} role={m.role} isSelf={m.user_id === ctx.user.id} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
