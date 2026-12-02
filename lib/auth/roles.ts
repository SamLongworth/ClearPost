// Role checks for the app. ALLOW-LISTS ONLY: every check names the roles that may do something, so a role the
// app does not know (a new database value such as the coming budget_holder, a typo, an empty value) is
// refused everywhere by default. Never write a check as "role !== 'viewer'" or "role === 'viewer' -> refuse".
// The database enforces the same rules again (has_role lists); these keep the app from acting first, which
// matters most where a route uses the service role (upload start, Xero sync).

/** The AP roles that use the main app. Anything else never reaches the shell. */
export const STAFF_ROLES = ["admin", "approver", "viewer"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export function isStaffRole(role: unknown): role is StaffRole {
  return typeof role === "string" && (STAFF_ROLES as readonly string[]).includes(role);
}

/** Upload, code, decide, sync Xero, acknowledge alerts: admins and approvers only. */
export function canWrite(role: unknown): boolean {
  return role === "admin" || role === "approver";
}

/** Connect or disconnect Xero, verify bank details, see the Errors page: admins only. */
export function isAdmin(role: unknown): boolean {
  return role === "admin";
}

/** The restricted department-approval role: the portal only, never the AP app. */
export function isBudgetHolder(role: unknown): boolean {
  return role === "budget_holder";
}

/** Two-step verification is required for every role, including any the app does not know yet. */
export function requiresSecondFactor(role: unknown): boolean {
  void role; // deliberately the same answer for every role
  return true;
}
