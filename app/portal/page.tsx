import type { Metadata } from "next";
import Link from "next/link";
import { Chip } from "@/components/ui/Chip";
import { formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getPortalContext } from "@/lib/tenancy/portalContext";
import { money, requestState, type PortalRequestRow } from "@/modules/portal/view";

export const metadata: Metadata = { title: "Your requests" };

function RequestItem({ r }: { r: PortalRequestRow }) {
  const s = requestState(r.state);
  return (
    <li className="border-t border-divider first:border-t-0">
      <Link href={`/portal/${r.request_id}`} className="flex flex-col gap-1 px-4 py-3 text-ink no-underline hover:bg-surface-subtle hover:no-underline">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0 break-words font-medium">{r.supplier ?? "Supplier not read"}</span>
          <span className="whitespace-nowrap font-medium tabular-nums">{money(r.gross, r.currency)}</span>
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
          <span>Invoice {r.invoice_number ?? "without a number"}</span>
          <span>{r.department}</span>
          <span>Sent {formatDate(r.requested_at)}</span>
          <Chip tone={s.tone}>{s.label}</Chip>
        </span>
      </Link>
    </li>
  );
}

/** The budget holder's requests: waiting first, then decided and cancelled ones. */
export default async function PortalHome() {
  await getPortalContext();
  const { data } = await (await createClient()).rpc("portal_requests");
  const rows = (data ?? []) as PortalRequestRow[];
  const waiting = rows.filter((r) => r.state === "pending");
  const done = rows.filter((r) => r.state !== "pending");

  return (
    <div className="mx-auto flex max-w-[760px] flex-col gap-4 px-4 py-5">
      <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Your approval requests</h1>
      <section aria-label="Waiting for you" className="rounded-panel border border-line bg-surface">
        <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Waiting for you</h2>
        {waiting.length === 0 ? (
          <p className="m-0 px-4 py-3 text-muted">Nothing is waiting for you.</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {waiting.map((r) => (
              <RequestItem key={r.request_id} r={r} />
            ))}
          </ul>
        )}
      </section>
      {done.length > 0 && (
        <section aria-label="Earlier requests" className="rounded-panel border border-line bg-surface">
          <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Earlier requests</h2>
          <ul className="m-0 list-none p-0">
            {done.map((r) => (
              <RequestItem key={r.request_id} r={r} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
