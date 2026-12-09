import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { appBase, invitationLink } from "@/lib/email/links";
import { sendEmail } from "@/lib/email/send";

/*
  Forgot password (security review finding 3). The person asks on /forgot; if the address has a Clearpost
  account in an organisation, a one-time reset link goes through Clearpost's own outbox. Opening the link changes
  nothing; pressing the button on the page signs them in for that session only, and they choose a new password
  on /welcome. Two-step verification is still required afterwards: a reset never removes it.
  The answer on the page is the same whether or not the address has an account, so addresses cannot be probed.
  At most RESETS_PER_HOUR emails per address an hour.
*/

export const RESETS_PER_HOUR = 3;
const ADDRESS = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;

export async function requestPasswordReset(service: SupabaseClient, rawEmail: string, now: Date = new Date()): Promise<void> {
  const email = rawEmail.trim().toLowerCase();
  if (!ADDRESS.test(email) || email.length > 320) return;
  const since = new Date(now.getTime() - 3_600_000).toISOString();
  const { count } = await service.from("email_outbox").select("id", { count: "exact", head: true }).eq("template", "password_reset").eq("to_address", email).gte("created_at", since);
  if ((count ?? 0) >= RESETS_PER_HOUR) return;

  const { data: link, error } = await service.auth.admin.generateLink({ type: "recovery", email });
  const userId = link?.user?.id;
  const tokenHash = link?.properties?.hashed_token;
  if (error || !userId || !tokenHash) return; // no such account: say nothing different
  const { data: membership } = await service.from("memberships").select("tenant_id").eq("user_id", userId).limit(1).maybeSingle();
  if (!membership) return; // removed from every organisation: nothing to sign in to
  const base = appBase();
  await sendEmail(service, {
    template: "password_reset",
    data: { link: invitationLink(base, tokenHash, "recovery") },
    tenantId: membership.tenant_id as string,
    to: { userId, address: email },
    invoiceId: null,
    requestId: null,
    base,
  });
  await recordSystemEvent(service, { tenantId: membership.tenant_id as string, type: "tenant.password_reset_requested", detail: { summary: "A password reset link was emailed", user_id: userId } });
}
