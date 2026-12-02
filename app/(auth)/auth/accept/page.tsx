import type { Metadata } from "next";
import { AcceptInvitationForm } from "@/components/auth/InvitationForms";
import { Panel } from "@/components/ui/Panel";

export const metadata: Metadata = { title: "Accept invitation" };

/**
 * The invitation link opens this page. Opening it changes nothing: the one-time token is used only when the
 * person presses Accept (a POST), so a mail scanner that opens links cannot use it up.
 */
export default async function AcceptInvitationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const type = params.type === "invite" || params.type === "magiclink" ? params.type : null;
  const tokenHash = typeof params.token_hash === "string" && /^[0-9a-f]{40,128}$/.test(params.token_hash) && type ? params.token_hash : null;
  return (
    <Panel label="Accept invitation" className="p-6">
      <h1 className="m-0 mb-1 text-[22px] font-semibold tracking-[-0.015em]">Approve invoices in Clearpost</h1>
      {tokenHash ? (
        <>
          <p className="mb-4 mt-1 text-muted">You have been invited to approve invoices. If you are new to Clearpost, you will set a password and set up two-step verification next.</p>
          <AcceptInvitationForm tokenHash={tokenHash} type={type!} />
        </>
      ) : (
        <p role="alert" className="mb-0 mt-1 text-flagged-fg">
          This invitation link is not valid. Ask your administrator to invite you again.
        </p>
      )}
    </Panel>
  );
}
