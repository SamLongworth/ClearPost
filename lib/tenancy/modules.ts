// Catalogue of modules a tenant can hold. Entitlements (database) say which are active.
// This is a plain list, not a plugin system.
export type ModuleDef = { key: string; name: string; description: string; href: string };

export const MODULES: ModuleDef[] = [
  {
    key: "ap",
    name: "Accounts payable",
    description:
      "Supplier invoices from your mailbox, coded and checked, then posted to Xero as draft bills after approval.",
    href: "/review-queue",
  },
  {
    key: "credit_control",
    name: "Credit control",
    description: "Chasers drafted from your ledger, customer replies logged, and payments matched to invoices.",
    href: "/",
  },
  {
    key: "month_end",
    name: "Month-end commentary",
    description: "Variance commentary and management pack drafts from your Xero data, ready for review.",
    href: "/",
  },
];
