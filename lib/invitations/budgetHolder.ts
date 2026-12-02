import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { appBase, invitationLink } from "@/lib/email/links";
import { sendEmail } from "@/lib/email/send";

/*
  Inviting a budget holder (docs/department-approval-plan.md, decision 7).
    1. The database authorises it as the signed-in admin (two-step verified) and records it in the audit
       trail: authorize_budget_holder_invite. It also creates the department if it is new.
    2. The server creates the account and a one-time invitation token with the service role. Supabase sends
       nothing itself: the invitation goes through Clearpost's own outbox (lib/email).
    3. The membership (budget_holder) and department are added, and the invitation email is recorded.
  The person then accepts it (app/(auth)/auth/accept), sets a password (/welcome) and enrols in two-step
  verification at first sign-in (/mfa). Their account is marked needs_password until then.
*/

export type InviteInput = { tenantId: string; tenantName: string; email: string; name: string; department: string };
export type InviteResult = { ok: true } | { error: string };

// The database's own plain-English messages for these codes; anything else gets a generic message.
const OUR_CODES = new Set(["42501", "22023", "22001", "28000"]);

export async function inviteBudgetHolder(userClient: SupabaseClient, service: SupabaseClient, input: InviteInput): Promise<InviteResult> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();

  // 1. Authorised as the admin, in the database.
  const { data: departmentId, error: authErr } = await userClient.rpc("authorize_budget_holder_invite", {
    p_tenant: input.tenantId,
    p_email: email,
    p_name: name,
    p_department: input.department,
  });
  if (authErr || !departmentId) return { error: authErr?.code && OUR_CODES.has(authErr.code) ? authErr.message : "Could not invite. Try again." };
  const base = appBase();

  // 2. The account and its one-time token. Nothing is emailed by Supabase.
  const { data: link, error: linkErr } = await service.auth.admin.generateLink({
    type: "invite",
    email,
    options: { data: { full_name: name, needs_password: true } },
  });
  const userId = link?.user?.id;
  const tokenHash = link?.properties?.hashed_token;
  if (linkErr || !userId || !tokenHash) {
    await recordSystemEvent(service, {
      tenantId: input.tenantId,
      type: "tenant.budget_holder_invite_failed",
      detail: { summary: "Budget holder invitation could not be created (the email may already have a Clearpost account)" },
    });
    return { error: "That email address already has a Clearpost account, or the invitation could not be created. Contact Clearpost support." };
  }

  // 3. Membership, department and the invitation email.
  const { error: memErr } = await service.from("memberships").insert({ user_id: userId, tenant_id: input.tenantId, role: "budget_holder" });
  if (memErr) return { error: "Could not add the budget holder. Contact Clearpost support." };
  const { error: depErr } = await service.from("department_members").insert({ department_id: departmentId, tenant_id: input.tenantId, user_id: userId });
  if (depErr) return { error: "Could not add the budget holder to the department. Contact Clearpost support." };
  await sendEmail(service, {
    template: "budget_holder_invitation",
    data: { orgName: input.tenantName, link: invitationLink(base, tokenHash) },
    tenantId: input.tenantId,
    to: { userId, address: email },
    invoiceId: null,
    requestId: null,
    base,
  });
  return { ok: true };
}

/** Once an invitation is accepted, its one-time link is removed from the outbox. */
export async function clearInvitationLinks(service: SupabaseClient, userId: string): Promise<void> {
  const { data } = await service
    .from("email_outbox")
    .select("id, body_text, link")
    .eq("to_user_id", userId)
    .eq("template", "budget_holder_invitation")
    .eq("link_cleared", false);
  for (const row of data ?? []) {
    const body = row.link ? String(row.body_text).split(String(row.link)).join("[invitation link removed after it was used]") : row.body_text;
    await service.from("email_outbox").update({ link: null, body_text: body, link_cleared: true }).eq("id", row.id);
  }
}
