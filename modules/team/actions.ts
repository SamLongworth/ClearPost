"use server";

import { revalidatePath } from "next/cache";
import { BAN_DURATION } from "@/lib/approvals/removal";
import { isAdmin } from "@/lib/auth/roles";
import { inviteStaff, type StaffRoleInvite } from "@/lib/invitations/staff";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getShellContext } from "@/lib/tenancy/context";

/*
  Team management (admins). Every change is decided and audited by the database (migration 0044), run as the
  signed-in admin; these actions only pass the request on and show the database's answer.
*/

export type TeamState = { ok?: string; error?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OUR_CODES = new Set(["42501", "22023", "22001", "28000"]);
const ROLES: StaffRoleInvite[] = ["admin", "approver", "viewer"];
const say = (e: { code?: string; message: string } | null, fallback: string) => (e?.code && OUR_CODES.has(e.code) ? e.message : fallback);

export async function inviteMember(_prev: TeamState, form: FormData): Promise<TeamState> {
  const ctx = await getShellContext();
  if (!isAdmin(ctx.role)) return { error: "Only an admin can invite people." };
  const role = String(form.get("role") ?? "") as StaffRoleInvite;
  if (!ROLES.includes(role)) return { error: "Choose admin, approver or viewer." };
  const r = await inviteStaff(await createClient(), createServiceClient(), {
    tenantId: ctx.tenant.id,
    tenantName: ctx.tenant.name,
    email: String(form.get("email") ?? ""),
    name: String(form.get("name") ?? ""),
    role,
  });
  revalidatePath("/settings/team");
  return "error" in r ? { error: r.error } : { ok: "Invitation sent. They will appear as invited until they accept." };
}

export async function changeRole(_prev: TeamState, form: FormData): Promise<TeamState> {
  const ctx = await getShellContext();
  if (!isAdmin(ctx.role)) return { error: "Only an admin can change roles." };
  const userId = String(form.get("userId") ?? "");
  const role = String(form.get("role") ?? "") as StaffRoleInvite;
  if (!UUID.test(userId) || !ROLES.includes(role)) return { error: "Invalid request." };
  const { error } = await (await createClient()).rpc("set_member_role", { p_tenant: ctx.tenant.id, p_user: userId, p_role: role });
  revalidatePath("/settings/team");
  return error ? { error: say(error, "Could not change the role. Try again.") } : { ok: "Role changed." };
}

export async function renameMember(_prev: TeamState, form: FormData): Promise<TeamState> {
  const ctx = await getShellContext();
  if (!isAdmin(ctx.role)) return { error: "Only an admin can change names." };
  const userId = String(form.get("userId") ?? "");
  if (!UUID.test(userId)) return { error: "Invalid request." };
  const { error } = await (await createClient()).rpc("set_member_name", { p_tenant: ctx.tenant.id, p_user: userId, p_name: String(form.get("name") ?? "") });
  revalidatePath("/settings/team");
  return error ? { error: say(error, "Could not change the name. Try again.") } : { ok: "Name changed." };
}

/** Removes someone from the team; if they belong to no other organisation, they can no longer sign in. */
export async function removeMember(_prev: TeamState, form: FormData): Promise<TeamState> {
  const ctx = await getShellContext();
  if (!isAdmin(ctx.role)) return { error: "Only an admin can remove people." };
  const userId = String(form.get("userId") ?? "");
  if (!UUID.test(userId)) return { error: "Invalid request." };
  const { error } = await (await createClient()).rpc("remove_member", { p_tenant: ctx.tenant.id, p_user: userId });
  if (error) return { error: say(error, "Could not remove them. Try again.") };
  // Blocked from signing in only when they belong to no other organisation, and only if that is known for certain:
  // a failed lookup must never lock someone out of their other organisations (review Tier 2, T2.12).
  const service = createServiceClient();
  revalidatePath("/settings/team");
  const { data: others, error: lookupError } = await service.from("memberships").select("tenant_id").eq("user_id", userId).limit(1);
  if (lookupError) return { ok: "Removed from this organisation. Clearpost could not check their other organisations, so their sign-in was left as it is." };
  if (others?.length) return { ok: "Removed. They belong to another organisation, so they can still sign in there." };
  const { error: banError } = await service.auth.admin.updateUserById(userId, { ban_duration: BAN_DURATION });
  if (banError) return { ok: "Removed from this organisation, but Clearpost could not block their sign-in. They can no longer see anything here." };
  return { ok: "Removed. They can no longer sign in." };
}
