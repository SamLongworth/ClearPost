// One place for the product name, so renaming is a one-line change.
export const PRODUCT_NAME = "Clearpost";

// Admins and approvers must pass a second factor before using the app. The database
// also refuses their writes without one (aal2). Viewers may enrol; without it they
// cannot see connections or settings.
export const MFA_REQUIRED_ROLES = ["admin", "approver"] as const;
