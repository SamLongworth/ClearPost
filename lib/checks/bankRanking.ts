// Which of a supplier's stored bank accounts count as "on file" for the bank check (pure, unit tested).
//
//  - Superseded accounts never count. Accounts hashed under another hash key version cannot be compared.
//  - An admin-verified account ranks above everything else: if the supplier has any, ONLY verified accounts
//    count, so details from Xero can never make an invoice pass against an admin's verification.
//  - Otherwise the current Xero-sourced account (and any other unverified account) counts.
//  - A Xero-sourced account that replaced different details between syncs is a "recent change" until an admin
//    acknowledges it, or for XERO_CHANGE_WARN_DAYS: an invoice matching it warns instead of passing.

export const XERO_CHANGE_WARN_DAYS = 7;

export type StoredAccount = {
  supplierId: string;
  hash: string;
  hashKeyVersion: number;
  status: string; // unverified | verified | superseded
  source: string; // xero | invoice | manual
  xeroChangedAt: string | null;
  acknowledgedAt: string | null;
};

export type RecentXeroChange = { hash: string; changedOn: string; warnUntil: string };

export type OnFile = { hashes: string[]; recentChanges: RecentXeroChange[] };

const day = 86_400_000;

export function accountsOnFile(rows: StoredAccount[], supplierId: string, hashKeyVersion: number, now: Date): OnFile {
  const live = rows.filter((r) => r.supplierId === supplierId && r.status !== "superseded" && r.hashKeyVersion === hashKeyVersion);
  const verified = live.filter((r) => r.status === "verified");
  const counted = verified.length > 0 ? verified : live;
  const recentChanges = counted
    .filter((r) => r.status !== "verified" && r.source === "xero" && r.xeroChangedAt !== null && r.acknowledgedAt === null)
    .filter((r) => now.getTime() - new Date(r.xeroChangedAt as string).getTime() < XERO_CHANGE_WARN_DAYS * day)
    .map((r) => ({
      hash: r.hash,
      changedOn: (r.xeroChangedAt as string).slice(0, 10),
      warnUntil: new Date(new Date(r.xeroChangedAt as string).getTime() + XERO_CHANGE_WARN_DAYS * day).toISOString().slice(0, 10),
    }));
  return { hashes: counted.map((r) => r.hash), recentChanges };
}
