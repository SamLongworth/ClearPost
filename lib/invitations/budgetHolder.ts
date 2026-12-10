import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { markNeedsPassword } from "@/lib/auth/firstPassword";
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
  verification at first sign-in (/mfa). Their account is marked as needing a password (app_metadata, server-only)
  until then.
  Re-adding a removed budget holder: their account still exists (kept for the audit trail, blocked from
  signing in). If it belongs to no organisation, the block is lifted and they get a one-time sign-in link
  instead; they keep their password and authenticator. Audited as tenant.budget_holder_readded.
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
    options: { data: { full_name: name } },
  });
  let userId = link?.user?.id;
  let tokenHash = link?.properties?.hashed_token;
  let linkType: InvitationType = "invite";
  if (linkErr && isExistingAccount(linkErr)) {
    // The account already exists: a budget holder who was removed (possibly blocked from signing in).
    const readd = await prepareReadd(service, email);
    if ("error" in readd) {
      await recordSystemEvent(service, { tenantId: input.tenantId, type: "tenant.budget_holder_invite_failed", detail: { summary: `Budget holder invitation refused: ${readd.reason}` } });
      return { error: readd.error };
    }
    ({ userId, tokenHash } = readd);
    linkType = "magiclink";
    await recordSystemEvent(service, {
      tenantId: input.tenantId,
      type: "tenant.budget_holder_readded",
      detail: { summary: `A previously removed budget holder was re-added${readd.wasBlocked ? " and allowed to sign in again" : ""}`, user_id: userId ?? null, unblocked: readd.wasBlocked },
    });
  }
  if ((linkErr && linkType === "invite") || !userId || !tokenHash) {
    await recordSystemEvent(service, {
      tenantId: input.tenantId,
      type: "tenant.budget_holder_invite_failed",
      detail: { summary: "Budget holder invitation could not be created (the email may already have a Clearpost account)" },
    });
    return { error: "That email address already has a Clearpost account, or the invitation could not be created. Contact Clearpost support." };
  }
  // A new account waits for its first password (server-only flag: lib/auth/firstPassword.ts).
  if (linkType === "invite") await markNeedsPassword(service, userId, true);

  // 3. Membership, department and the invitation email.
  const { error: memErr } = await service.from("memberships").insert({ user_id: userId, tenant_id: input.tenantId, role: "budget_holder" });
  if (memErr) return { error: "Could not add the budget holder. Contact Clearpost support." };
  const { error: depErr } = await service.from("department_members").insert({ department_id: departmentId, tenant_id: input.tenantId, user_id: userId });
  if (depErr) return { error: "Could not add the budget holder to the department. Contact Clearpost support." };
  await sendEmail(service, {
    template: "budget_holder_invitation",
    data: { orgName: input.tenantName, link: invitationLink(base, tokenHash, linkType) },
    tenantId: input.tenantId,
    to: { userId, address: email },
    invoiceId: null,
    requestId: null,
    base,
  });
  return { ok: true };
}

type InvitationType = "invite" | "magiclink";

export function isExistingAccount(err: { status?: number; code?: string; message?: string }): boolean {
  return err.code === "email_exists" || err.status === 422 || /already been registered|already registered|already exists/i.test(err.message ?? "");
}

/**
 * Re-adding someone whose account exists. Allowed only when it belongs to no organisation at all (a removed
 * budget holder); someone who is a member elsewhere needs Clearpost support. Their sign-in block is lifted,
 * and they get a one-time sign-in link (they keep their password and authenticator).
 */
export async function prepareReadd(service: SupabaseClient, email: string): Promise<{ userId: string; tokenHash: string; wasBlocked: boolean } | { error: string; reason: string }> {
  const { data: link, error } = await service.auth.admin.generateLink({ type: "magiclink", email });
  const user = link?.user;
  const tokenHash = link?.properties?.hashed_token;
  if (error || !user || !tokenHash) return { error: "Could not create the invitation. Contact Clearpost support.", reason: "no sign-in link" };
  const { data: memberships, error: memErr } = await service.from("memberships").select("tenant_id").eq("user_id", user.id).limit(1);
  if (memErr) return { error: "Could not check the account. Try again.", reason: "membership check failed" };
  if ((memberships ?? []).length > 0) {
    return { error: "That email address belongs to someone in another organisation on Clearpost. Contact Clearpost support.", reason: "member of another organisation" };
  }
  const bannedUntil = (user as { banned_until?: string | null }).banned_until;
  const wasBlocked = !!bannedUntil && new Date(bannedUntil).getTime() > Date.now();
  if (wasBlocked) {
    const { error: unbanErr } = await service.auth.admin.updateUserById(user.id, { ban_duration: "none" });
    if (unbanErr) return { error: "Could not allow the person to sign in again. Contact Clearpost support.", reason: "unblock failed" };
  }
  return { userId: user.id, tokenHash, wasBlocked };
}

/** Once an invitation is accepted, its one-time link is removed from the outbox. */
export async function clearInvitationLinks(service: SupabaseClient, userId: string): Promise<void> {
  const { data } = await service
    .from("email_outbox")
    .select("id, body_text, link")
    .eq("to_user_id", userId)
    .in("template", ["budget_holder_invitation", "staff_invitation", "password_reset"])
    .eq("link_cleared", false);
  for (const row of data ?? []) {
    const body = row.link ? String(row.body_text).split(String(row.link)).join("[invitation link removed after it was used]") : row.body_text;
    await service.from("email_outbox").update({ link: null, body_text: body, link_cleared: true }).eq("id", row.id);
  }
}
