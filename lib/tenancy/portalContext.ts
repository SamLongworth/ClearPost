import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { isBudgetHolder, isStaffRole } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";

export type PortalContext = {
  user: { id: string; email: string; name: string };
  tenant: { id: string; name: string };
};

type TenantRow = { id: string; name: string };

/**
 * The department approver portal's context. Only budget holders: AP staff are sent to the AP app, anyone
 * else to /no-access. Two-step verification is required on every session (enrolment at first sign-in), and
 * an invited budget holder must set a password first. What a budget holder may see is decided by the
 * database's portal functions, never here.
 */
export const getPortalContext = cache(async (): Promise<PortalContext> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if ((user.user_metadata as { needs_password?: unknown } | null)?.needs_password === true) redirect("/welcome");

  const { data: memberships } = await supabase.from("memberships").select("role, tenants(id, name)").eq("user_id", user.id);
  const rows = (memberships ?? []).map((m) => ({ role: m.role as unknown, tenant: m.tenants as unknown as TenantRow | null }));
  const holder = rows.filter((m) => isBudgetHolder(m.role) && m.tenant !== null).sort((a, b) => a.tenant!.name.localeCompare(b.tenant!.name))[0];
  if (!holder) {
    if (rows.some((m) => isStaffRole(m.role))) redirect("/");
    redirect("/no-access");
  }

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== "aal2") redirect("/mfa");

  // The portal is part of accounts payable: without it, the person is told so (the database refuses anyway).
  const { data: hasAp } = await supabase.rpc("has_module", { p_tenant: holder.tenant!.id, p_module: "ap" });
  if (hasAp !== true) redirect("/no-modules");

  const { data: ownName } = await supabase.rpc("current_member_name");
  const email = user.email ?? "";
  return { user: { id: user.id, email, name: (typeof ownName === "string" && ownName.trim()) || email }, tenant: { id: holder.tenant!.id, name: holder.tenant!.name } };
});
