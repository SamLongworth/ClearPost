import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { devToolsEnabled } from "@/lib/devTools";
import { createServiceClient } from "@/lib/supabase/service";
import { getShellContext } from "@/lib/tenancy/context";

export const metadata: Metadata = { title: "Outbox (development)" };
export const dynamic = "force-dynamic";

type Row = { id: string; created_at: string; template: string; to_address: string; subject: string; body_text: string; state: string };

/**
 * Development only, and AP staff only: every email the app has "sent", as the recipient would see it (the
 * outbox transport sends nothing). Outside development this page does not exist: the proxy answers 404 for /dev/*, and this
 * page calls notFound() itself before touching the database (lib/devTools.ts).
 */
export default async function OutboxPage() {
  if (!devToolsEnabled()) notFound();
  // AP staff only, even in development: budget holders are sent to the portal, signed-out visitors to sign in.
  await getShellContext();
  const { data } = await createServiceClient()
    .from("email_outbox")
    .select("id, created_at, template, to_address, subject, body_text, state")
    .order("created_at", { ascending: false })
    .limit(100);
  const rows = (data ?? []) as Row[];

  return (
    <main className="mx-auto flex max-w-[880px] flex-col gap-4 px-6 py-8">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Outbox</h1>
        <p className="m-0 text-muted">Development only. Emails are recorded here and never sent. Newest first, at most 100.</p>
      </div>
      {rows.length === 0 ? (
        <p className="m-0 text-muted">No emails yet.</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {rows.map((r) => (
            <li key={r.id} aria-label={r.subject} className="rounded-panel border border-line bg-surface p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold">{r.subject}</span>
                <span className="text-[12px] tabular-nums text-muted">{new Date(r.created_at).toLocaleString("en-GB")}</span>
              </div>
              <div className="mt-1 text-[12px] text-muted">
                To {r.to_address} · {r.template} · {r.state}
              </div>
              <pre className="mt-3 mb-0 whitespace-pre-wrap font-sans leading-normal text-ink-secondary">{r.body_text}</pre>
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
