import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isBudgetHolder, isStaffRole, requiresSecondFactor, type StaffRole } from "@/lib/auth/roles";
import { activeModules } from "./activeModules";
import type { ModuleKey } from "./modules";

/** Only the AP roles reach the shell (lib/auth/roles.ts). Budget holders are sent to /portal; any other role to /no-access. */
export type Role = StaffRole;

export type ShellContext = {
  user: { id: string; email: string; name: string };
  tenant: { id: string; name: string; slug: string; isSample: boolean };
  role: Role;
  /** Second factor verified in this session. Connections and settings are only readable with it. */
  aal2: boolean;
  xero: { orgName: string | null; status: string; lastSyncedAt: string | null } | null;
  /** The modules the organisation has, live today (module_entitlements; the database enforces them). */
  modules: ModuleKey[];
};

type TenantRow = { id: string; name: string; slug: string; is_sample: boolean };

/**
 * Resolves the signed-in user, their tenant and role. Everything is read through
 * the user's own session, so RLS decides what is visible. Redirects when the
 * user is signed out, has no tenant, or still owes a second factor.
 * Cached per request so the layout and the page share one lookup.
 */
export const getShellContext = cache(async (): Promise<ShellContext> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: memberships } = await supabase
    .from("memberships")
    .select("role, tenants(id, name, slug, is_sample)")
    .eq("user_id", user.id);

  // Allow-list: a membership whose role the shell does not know is ignored, never cast to an AP role.
  const rows = (memberships ?? [])
    .map((m) => ({ role: m.role as unknown, tenant: m.tenants as unknown as TenantRow | null }))
    .filter((m): m is { role: Role; tenant: TenantRow } => m.tenant !== null && isStaffRole(m.role))
    .sort((a, b) => a.tenant.name.localeCompare(b.tenant.name));

  // One tenant per user in v1. A tenant switcher can choose among `rows` later.
  const active = rows[0];
  if (!active) {
    // Budget holders use the portal, never the AP app. Any other role still has no access.
    if ((memberships ?? []).some((m) => isBudgetHolder(m.role))) redirect("/portal");
    redirect("/no-access");
  }

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const needsSecondFactor =
    aal?.currentLevel !== "aal2" &&
    (aal?.nextLevel === "aal2" || requiresSecondFactor(active.role));
  if (needsSecondFactor) redirect("/mfa");

  const { data: xero } = await supabase
    .from("connections")
    .select("external_org_name, status, last_synced_at")
    .eq("tenant_id", active.tenant.id)
    .eq("provider", "xero")
    .maybeSingle();

  // The name an admin set (member_profiles), never the person's own editable user data (security review, finding 2).
  const [{ data: ownName }, modules] = await Promise.all([supabase.rpc("current_member_name"), activeModules(supabase, active.tenant.id)]);
  const email = user.email ?? "";

  return {
    user: { id: user.id, email, name: (typeof ownName === "string" && ownName.trim()) || email },
    tenant: {
      id: active.tenant.id,
      name: active.tenant.name,
      slug: active.tenant.slug,
      isSample: active.tenant.is_sample,
    },
    role: active.role,
    aal2: aal?.currentLevel === "aal2",
    xero: xero
      ? { orgName: xero.external_org_name, status: xero.status, lastSyncedAt: xero.last_synced_at }
      : null,
    modules,
  };
});
