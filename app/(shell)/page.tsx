import type { Metadata } from "next";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Chip, type ChipTone } from "@/components/ui/Chip";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { formatActivityTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getShellContext } from "@/lib/tenancy/context";
import { MODULES } from "@/lib/tenancy/modules";

export const metadata: Metadata = { title: "Overview" };

const AWAITING = ["needs_review", "ready", "flagged"];

const PROVIDERS = [
  { provider: "xero", name: "Xero" },
  { provider: "mailbox", name: "Invoice mailbox" },
  { provider: "sage", name: "Sage" },
] as const;

type ConnectionView = { name: string; detail: string; tone: ChipTone; state: string; action: string };

function describeConnection(
  provider: (typeof PROVIDERS)[number]["provider"],
  row: { external_org_name: string | null; status: string } | undefined,
): Omit<ConnectionView, "name"> {
  if (!row || row.status === "disconnected" || row.status === "revoked") {
    const detail =
      provider === "sage"
        ? "No Sage organisation linked to this account."
        : provider === "xero"
          ? "No Xero organisation linked to this account."
          : "No invoice mailbox is forwarding to Clearpost yet.";
    return { detail, tone: "review", state: "Not connected", action: "Connect" };
  }
  if (row.status === "needs_reauth") {
    return {
      detail: `${row.external_org_name ?? "Connection"}. Sign in to Xero again to continue syncing.`,
      tone: "flagged",
      state: "Needs reconnecting",
      action: "Manage",
    };
  }
  if (provider === "mailbox") {
    return {
      detail: `${row.external_org_name ?? "Mailbox"}. Forwarding to Clearpost.`,
      tone: "ready",
      state: "Receiving",
      action: "Manage",
    };
  }
  return { detail: row.external_org_name ?? "", tone: "ready", state: "Connected", action: "Manage" };
}

export default async function OverviewPage() {
  const ctx = await getShellContext();
  const supabase = await createClient();

  const [entitlements, connections, events, awaiting] = await Promise.all([
    supabase.from("module_entitlements").select("module_key, status").eq("tenant_id", ctx.tenant.id),
    supabase.from("connections").select("provider, external_org_name, status").eq("tenant_id", ctx.tenant.id),
    supabase
      .from("invoice_events")
      .select("id, event_type, detail, created_at")
      .eq("tenant_id", ctx.tenant.id)
      .order("created_at", { ascending: false })
      .limit(6),
    supabase
      .from("invoices")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", ctx.tenant.id)
      .in("status", AWAITING),
  ]);

  const entitlementByKey = new Map((entitlements.data ?? []).map((e) => [e.module_key, e.status]));
  const connectionByProvider = new Map((connections.data ?? []).map((c) => [c.provider, c]));
  const awaitingCount = awaiting.count ?? 0;

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-7 px-8 py-6">
      <div>
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">{ctx.tenant.name}</h1>
        <p className="mb-0 mt-1 text-muted">Your finance automation modules, connections and recent activity.</p>
      </div>

      <section aria-labelledby="modules-heading">
        <h2 id="modules-heading" className="mb-3 mt-0 text-[13px] font-semibold">
          Modules
        </h2>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-4">
          {MODULES.map((m) => {
            const active = entitlementByKey.get(m.key) === "active";
            return (
              <div key={m.key} className="flex min-h-[168px] flex-col gap-3 rounded-panel border border-line bg-surface p-4">
                <div className="flex items-center justify-between">
                  <h3 className="m-0 text-[15px] font-semibold tracking-[-0.01em]">{m.name}</h3>
                  <Chip tone={active ? "ready" : "neutral"}>{active ? "Active" : "Available"}</Chip>
                </div>
                <p className="m-0 leading-normal text-ink-secondary">{m.description}</p>
                <div className="mt-auto flex items-center justify-between gap-2">
                  <span className="text-[12px] text-muted">
                    {active && m.key === "ap" ? `${awaitingCount} awaiting review` : active ? "Active" : "Not enabled"}
                  </span>
                  {active ? (
                    <ButtonLink href={m.href} variant="primary" size="sm">
                      Open
                    </ButtonLink>
                  ) : (
                    <Button size="sm" disabled title="Ask your Clearpost contact to enable this module.">
                      Request
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="flex flex-wrap items-start gap-4">
        <Panel label="Connections" className="min-w-0 flex-[1_1_440px]">
          <PanelHeader>Connections</PanelHeader>
          <ul className="m-0 list-none p-0">
            {PROVIDERS.map((p) => {
              const v = describeConnection(p.provider, connectionByProvider.get(p.provider));
              return (
                <li key={p.provider} className="flex items-center gap-3 border-t border-divider px-4 py-3 first:border-t-0">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{p.name}</div>
                    <div className="mt-0.5 text-[12px] text-muted">{v.detail}</div>
                  </div>
                  <Chip tone={v.tone}>{v.state}</Chip>
                  <Button size="sm" className="px-3" disabled title="Available once the connection screens are built.">
                    {v.action}
                  </Button>
                </li>
              );
            })}
          </ul>
        </Panel>

        <Panel label="Recent activity" className="min-w-0 flex-[1_1_440px]">
          <PanelHeader>Recent activity</PanelHeader>
          {(events.data ?? []).length === 0 ? (
            <p className="m-0 px-4 py-3 text-muted">No activity yet.</p>
          ) : (
            <ol className="m-0 list-none p-0">
              {(events.data ?? []).map((e) => {
                const summary = (e.detail as { summary?: unknown } | null)?.summary;
                return (
                  <li key={e.id} className="flex gap-3.5 border-t border-divider px-4 py-3 first:border-t-0">
                    <span className="w-24 shrink-0 text-muted">{formatActivityTime(e.created_at)}</span>
                    <span>{typeof summary === "string" ? summary : e.event_type}</span>
                  </li>
                );
              })}
            </ol>
          )}
        </Panel>
      </div>
    </div>
  );
}
