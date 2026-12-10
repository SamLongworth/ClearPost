import type { Metadata } from "next";
import Link from "next/link";
import { getShellContext } from "@/lib/tenancy/context";

export const metadata: Metadata = { title: "Settings" };

/** Organisation settings for everyone; each module's own settings only when the organisation has that module. */
export default async function Page() {
  const ctx = await getShellContext();
  const admin = ctx.role === "admin";
  const ap = ctx.modules.includes("ap");
  return (
    <div className="flex flex-col gap-1 px-8 py-6">
      <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Settings</h1>
      <p className="m-0 text-muted">Your own settings, and your organisation&apos;s.</p>

      <h2 className="m-0 mt-4 text-[13px] font-semibold">Organisation</h2>
      <p className="m-0 mt-1">
        <Link href="/settings/notifications">Notifications</Link>: which emails you get from Clearpost.
      </p>
      {admin && (
        <p className="m-0 mt-1">
          <Link href="/settings/team">Team</Link>: invite admins, approvers and viewers, change roles and names, remove people.
        </p>
      )}
      {admin && (
        <p className="m-0 mt-1">
          <Link href="/settings/organisation">Organisation settings</Link>: how long invoice documents are kept, and when an invoice counts as ready to post.
        </p>
      )}
      <p className="m-0 mt-1">
        <Link href="/connections/xero">Connections</Link>: your Xero connection.
      </p>

      {ap && admin && (
        <>
          <h2 className="m-0 mt-4 text-[13px] font-semibold">Accounts payable</h2>
          <p className="m-0 mt-1">
            <Link href="/settings/email-intake">Email intake</Link>: your organisation&apos;s address for forwarding supplier invoices, Gmail confirmation codes, and
            the last emails received.
          </p>
          <p className="m-0 mt-1">
            <Link href="/settings/budget-holders">Budget holders</Link>: invite people outside the accounts team to approve invoices for their department.
          </p>
          <p className="m-0 mt-1">
            <Link href="/settings/errors">Errors</Link>: invoices that could not be posted to Xero, and background jobs that stopped.
          </p>
          <p className="m-0 mt-1">
            <Link href="/settings/metrics">Metrics</Link>: invoices received and posted, how many were ready without review, failures, and AI cost, by month.
          </p>
        </>
      )}
    </div>
  );
}
