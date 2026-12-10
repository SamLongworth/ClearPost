import { requireModule } from "@/lib/tenancy/entitlements";

/**
 * Every accounts payable page sits in this route group (the folder name does not appear in addresses). Without the
 * module, the organisation is sent to the home screen. Layouts are not re-run on every navigation, so each page
 * also calls requireModule("ap") itself; the database refuses the data either way (migration 0048).
 */
export default async function AccountsPayableLayout({ children }: { children: React.ReactNode }) {
  await requireModule("ap");
  return children;
}
