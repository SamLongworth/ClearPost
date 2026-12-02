import { canWrite } from "@/lib/auth/roles";
import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { ConfirmSubmitButton } from "@/components/ui/ConfirmButton";
import { Notice } from "@/components/ui/Notice";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getShellContext } from "@/lib/tenancy/context";
import { XERO_MESSAGES } from "@/lib/xero/messages";

export const metadata: Metadata = { title: "Xero connection" };

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 border-t border-divider px-4 py-2.5 first:border-t-0">
      <dt className="w-44 shrink-0 text-muted">{label}</dt>
      <dd className="m-0 min-w-0 flex-1">{children}</dd>
    </div>
  );
}

export default async function XeroConnectionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await getShellContext();
  const supabase = await createClient();
  const params = await searchParams;
  const flash = typeof params.status === "string" ? XERO_MESSAGES[params.status] : undefined;

  const { data: conn } = await supabase
    .from("connections")
    .select("external_org_name, status, scopes, last_synced_at, last_full_sync_at, last_sync_error, rate_limited_until, created_at")
    .eq("tenant_id", ctx.tenant.id)
    .eq("provider", "xero")
    .maybeSingle();

  const counts = await Promise.all(
    (["suppliers", "nominal_accounts", "tax_rates", "tracking_options"] as const).map((t) =>
      supabase.from(t).select("id", { count: "exact", head: true }).eq("tenant_id", ctx.tenant.id),
    ),
  );
  const [suppliers, accounts, taxRates, tracking] = counts.map((c) => c.count ?? 0);

  const live = conn && conn.status !== "disconnected" && conn.status !== "revoked";
  const state = !live
    ? { tone: "review" as const, label: "Not connected" }
    : conn.status === "needs_reauth"
      ? { tone: "flagged" as const, label: "Needs reconnecting" }
      : { tone: "ready" as const, label: "Connected" };

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-5 px-8 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[12px] text-muted">
            <Link href="/">Overview</Link> / Connections
          </div>
          <h1 className="m-0 mt-1 text-[22px] font-semibold tracking-[-0.015em]">Xero</h1>
        </div>
        <div className="flex gap-2">
          {live && conn.status === "connected" && canWrite(ctx.role) ? (
            <form action="/api/xero/sync" method="post">
              <Button type="submit">Sync now</Button>
            </form>
          ) : null}
          {ctx.role === "admin" && (!live || conn.status === "needs_reauth") ? (
            <form action="/api/xero/connect" method="post">
              <Button type="submit" variant="primary">
                {live ? "Reconnect Xero" : "Connect Xero"}
              </Button>
            </form>
          ) : null}
          {ctx.role === "admin" && live ? (
            <form action="/api/xero/disconnect" method="post">
              <ConfirmSubmitButton
                variant="danger"
                message="Disconnect Xero? Clearpost will lose access to this organisation until an admin connects it again."
              >
                Disconnect
              </ConfirmSubmitButton>
            </form>
          ) : null}
        </div>
      </div>

      {flash ? <Notice tone={flash.tone}>{flash.text}</Notice> : null}
      {live && conn.last_sync_error ? <Notice tone="error">Last sync problem: {conn.last_sync_error}</Notice> : null}

      <Panel label="Connection">
        <PanelHeader>Connection</PanelHeader>
        <dl className="m-0">
          <Row label="Status">
            <Chip tone={state.tone}>{state.label}</Chip>
          </Row>
          <Row label="Organisation">{conn?.external_org_name ?? "None"}</Row>
          <Row label="Last sync">
            <span className="font-mono text-[12px]">{conn?.last_synced_at ? formatDateTime(conn.last_synced_at) : "Not yet"}</span>
          </Row>
          <Row label="Last full contact sync">
            <span className="font-mono text-[12px]">{conn?.last_full_sync_at ? formatDateTime(conn.last_full_sync_at) : "Not yet"}</span>
          </Row>
          {conn?.rate_limited_until && new Date(conn.rate_limited_until) > new Date() ? (
            <Row label="Paused by Xero rate limit until">
              <span className="font-mono text-[12px]">{formatDateTime(conn.rate_limited_until)}</span>
            </Row>
          ) : null}
          <Row label="Permissions granted">
            {conn?.scopes?.length ? <span className="font-mono text-[12px]">{conn.scopes.join(" ")}</span> : "None"}
          </Row>
        </dl>
      </Panel>

      <Panel label="Synced from Xero">
        <PanelHeader>Synced from Xero</PanelHeader>
        <dl className="m-0">
          <Row label="Contacts">{suppliers}</Row>
          <Row label="Nominal codes">{accounts}</Row>
          <Row label="Tax rates">{taxRates}</Row>
          <Row label="Tracking options">{tracking}</Row>
        </dl>
        <p className="m-0 border-t border-divider px-4 py-3 text-muted">
          Clearpost syncs every six hours, fetching only what changed. <Link href="/suppliers">View suppliers and nominal codes</Link>.
        </p>
      </Panel>
    </div>
  );
}
