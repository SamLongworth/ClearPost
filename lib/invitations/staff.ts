import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { markNeedsPassword } from "@/lib/auth/firstPassword";
import { appBase, invitationLink } from "@/lib/email/links";
import { sendEmail } from "@/lib/email/send";
import { isExistingAccount, prepareReadd } from "./budgetHolder";

/*
  Inviting someone to the AP team as an admin, approver or viewer (team management; migration 0044).
    1. The database authorises it as the signed-in admin with two-step verification, and audits it:
       authorize_staff_invite.
    2. The server creates the account and a one-time token with the service role. The name the admin gave
       becomes the person's profile at account creation (member_profile_on_signup): they cannot change it.
    3. The membership is added and the invitation goes through Clearpost's own outbox.
  The person then accepts it (/auth/accept), sets a password (/welcome) and sets up two-step verification
  (/mfa). Someone whose account exists but belongs to no organisation (removed earlier) is re-added with a
  one-time sign-in link; someone in another organisation needs Clearpost support (one organisation per person).
*/

export type StaffRoleInvite = "admin" | "approver" | "viewer";
export type InviteStaffInput = { tenantId: string; tenantName: string; email: string; name: string; role: StaffRoleInvite };

const OUR_CODES = new Set(["42501", "22023", "22001", "28000"]);

export async function inviteStaff(userClient: SupabaseClient, service: SupabaseClient, input: InviteStaffInput): Promise<{ ok: true } | { error: string }> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  const { error: authErr } = await userClient.rpc("authorize_staff_invite", { p_tenant: input.tenantId, p_email: email, p_name: name, p_role: input.role });
  if (authErr) return { error: authErr.code && OUR_CODES.has(authErr.code) ? authErr.message : "Could not invite. Try again." };
  const base = appBase();

  const { data: link, error: linkErr } = await service.auth.admin.generateLink({ type: "invite", email, options: { data: { full_name: name } } });
  let userId = link?.user?.id;
  let tokenHash = link?.properties?.hashed_token;
  let linkType: "invite" | "magiclink" = "invite";
  if (linkErr && isExistingAccount(linkErr)) {
    const readd = await prepareReadd(service, email);
    if ("error" in readd) {
      await recordSystemEvent(service, { tenantId: input.tenantId, type: "tenant.member_invite_failed", detail: { summary: `Invitation refused: ${readd.reason}` } });
      return { error: readd.error };
    }
    ({ userId, tokenHash } = readd);
    linkType = "magiclink";
    // Their name, as this admin gave it.
    await service.from("member_profiles").upsert({ user_id: userId, full_name: name, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  }
  if ((linkErr && linkType === "invite") || !userId || !tokenHash) {
    await recordSystemEvent(service, { tenantId: input.tenantId, type: "tenant.member_invite_failed", detail: { summary: "Invitation could not be created" } });
    return { error: "The invitation could not be created. Contact Clearpost support." };
  }
  // A new account waits for its first password (server-only flag: lib/auth/firstPassword.ts).
  if (linkType === "invite") await markNeedsPassword(service, userId, true);

  const { error: memErr } = await service.from("memberships").insert({ user_id: userId, tenant_id: input.tenantId, role: input.role });
  if (memErr) return { error: "Could not add the person to the team. Contact Clearpost support." };
  await sendEmail(service, {
    template: "staff_invitation",
    data: { orgName: input.tenantName, role: input.role, link: invitationLink(base, tokenHash, linkType) },
    tenantId: input.tenantId,
    to: { userId, address: email },
    invoiceId: null,
    requestId: null,
    base,
  });
  return { ok: true };
}
