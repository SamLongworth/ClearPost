import type { Metadata } from "next";
import Link from "next/link";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Chip, type ChipTone } from "@/components/ui/Chip";
import { Notice } from "@/components/ui/Notice";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { formatActivityTime, formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getShellContext, type Role } from "@/lib/tenancy/context";
import { MODULES } from "@/lib/tenancy/modules";
import { XERO_MESSAGES } from "@/lib/xero/messages";
import { createServiceClient } from "@/lib/supabase/service";
import { onboardingSteps, type OnboardingFacts } from "@/modules/onboarding/checklist";
import { OnboardingChecklist } from "@/modules/onboarding/OnboardingChecklist";

/** The facts for the getting-started checklist (admins only). Two-step status needs the server's auth API. */
async function onboardingFacts(tenantId: string, xeroConnected: boolean): Promise<OnboardingFacts> {
  const service = createServiceClient();
  const [members, inbound, approved] = await Promise.all([
    service.from("memberships").select("user_id, role").eq("tenant_id", tenantId).in("role", ["admin", "approver", "viewer"]),
    service.from("inbound_messages").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId),
    service.from("invoices").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).not("approved_at", "is", null),
  ]);
  const staff = (members.data ?? []) as { user_id: string; role: string }[];
  const verified = await Promise.all(
    staff.map(async (m) => {
      const { data } = await service.auth.admin.mfa.listFactors({ userId: m.user_id });
      return (data?.factors ?? []).some((f) => f.status === "verified");
    }),
  );
  return {
    xeroConnected,
    staffCount: staff.length,
    staffWithoutTwoStep: verified.filter((v) => !v).length,
    approverCount: staff.filter((m) => m.role === "admin" || m.role === "approver").length,
    emailsReceived: inbound.count ?? 0,
    invoicesApproved: approved.count ?? 0,
  };
}

export const metadata: Metadata = { title: "Overview" };

const AWAITING = ["needs_review", "ready", "flagged"];

type ConnRow = { provider: string; external_org_name: string | null; status: string; last_synced_at: string | null };

function XeroAction({ row, role }: { row: ConnRow | undefined; role: Role }) {
  const connected = row && row.status !== "disconnected" && row.status !== "revoked";
  const connectForm = (label: string) =>
    role === "admin" ? (
      <form action="/api/xero/connect" method="post">
        <Button type="submit" size="sm" className="px-3" variant={label === "Reconnect" ? "primary" : "secondary"}>
          {label}
        </Button>
      </form>
    ) : (
      <Button size="sm" className="px-3" disabled title="Only an admin can connect Xero.">
        {label}
      </Button>
    );
  if (!connected) return connectForm("Connect");
  return (
    <div className="flex gap-2">
      {row.status === "needs_reauth" ? connectForm("Reconnect") : null}
      <ButtonLink href="/connections/xero" size="sm" className="px-3">
        Manage
      </ButtonLink>
    </div>
  );
}

function xeroState(row: ConnRow | undefined): { detail: string; tone: ChipTone; state: string } {
  if (!row || row.status === "disconnected" || row.status === "revoked") {
    return { detail: "No Xero organisation linked to this account.", tone: "review", state: "Not connected" };
  }
  if (row.status === "needs_reauth") {
    return {
      detail: `${row.external_org_name ?? "Xero"}. Authorisation expired. An admin needs to reconnect.`,
      tone: "flagged",
      state: "Needs reconnecting",
    };
  }
  const synced = row.last_synced_at ? `Last synced ${formatDateTime(row.last_synced_at)}.` : "First sync in progress.";
  return { detail: `${row.external_org_name ?? "Xero"}. ${synced}`, tone: "ready", state: "Connected" };
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await getShellContext();
  const supabase = await createClient();
  const params = await searchParams;
  const flash = typeof params.xero === "string" ? XERO_MESSAGES[params.xero] : undefined;

  const [entitlements, connections, events, awaiting, lastEmail] = await Promise.all([
    supabase.from("module_entitlements").select("module_key, status").eq("tenant_id", ctx.tenant.id),
    // Returns no rows without two-step verification (database policy).
    supabase.from("connections").select("provider, external_org_name, status, last_synced_at").eq("tenant_id", ctx.tenant.id),
    supabase
      .from("invoice_events")
      .select("id, event_type, detail, created_at")
      .eq("tenant_id", ctx.tenant.id)
      .order("created_at", { ascending: false })
      .limit(6),
    supabase.from("invoices").select("id", { count: "exact", head: true }).eq("tenant_id", ctx.tenant.id).in("status", AWAITING),
    supabase.from("inbound_messages").select("received_at").eq("tenant_id", ctx.tenant.id).order("received_at", { ascending: false }).limit(1).maybeSingle(),
  ]);

  const entitlementByKey = new Map((entitlements.data ?? []).map((e) => [e.module_key, e.status]));
  const byProvider = new Map(((connections.data ?? []) as ConnRow[]).map((c) => [c.provider, c]));
  const awaitingCount = awaiting.count ?? 0;
  const xero = xeroState(byProvider.get("xero"));
  const lastEmailAt = (lastEmail.data as { received_at?: string } | null)?.received_at ?? null;
  const steps = ctx.role === "admin" && ctx.aal2 ? onboardingSteps(await onboardingFacts(ctx.tenant.id, byProvider.get("xero")?.status === "connected")) : null;

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-7 px-8 py-6">
      <div>
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">{ctx.tenant.name}</h1>
        <p className="mb-0 mt-1 text-muted">Your finance automation modules, connections and recent activity.</p>
      </div>

      {flash ? <Notice tone={flash.tone}>{flash.text}</Notice> : null}

      {steps && steps.some((s) => !s.done) ? <OnboardingChecklist steps={steps} /> : null}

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
          {!ctx.aal2 ? (
            <p className="m-0 px-4 py-3 text-muted">
              Connection details are shown after two-step verification. <Link href="/mfa">Set it up now</Link>.
            </p>
          ) : (
            <ul className="m-0 list-none p-0">
              <li className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Xero</div>
                  <div className="mt-0.5 text-[12px] text-muted">{xero.detail}</div>
                </div>
                <Chip tone={xero.tone}>{xero.state}</Chip>
                <XeroAction row={byProvider.get("xero")} role={ctx.role} />
              </li>
              <li className="flex items-center gap-3 border-t border-divider px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Email intake</div>
                  <div className="mt-0.5 text-[12px] text-muted">
                    {lastEmailAt ? `Last email received ${formatDateTime(lastEmailAt)}.` : "No invoices have been emailed to your Clearpost address yet."}
                  </div>
                </div>
                <Chip tone={lastEmailAt ? "ready" : "review"}>{lastEmailAt ? "Receiving" : "No emails yet"}</Chip>
                {ctx.role === "admin" ? (
                  <ButtonLink href="/settings/email-intake" size="sm" className="px-3">
                    Manage
                  </ButtonLink>
                ) : (
                  <Button size="sm" className="px-3" disabled title="Only an admin can see the intake address.">
                    Manage
                  </Button>
                )}
              </li>
              <li className="flex items-center gap-3 border-t border-divider px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Sage</div>
                  <div className="mt-0.5 text-[12px] text-muted">No Sage organisation linked to this account.</div>
                </div>
                <Chip tone="review">Not connected</Chip>
                <Button size="sm" className="px-3" disabled title="Sage support arrives in a later release.">
                  Connect
                </Button>
              </li>
            </ul>
          )}
        </Panel>

        <Panel label="Recent activity" className="min-w-0 flex-[1_1_440px]">
          <PanelHeader>
            <span className="flex items-baseline justify-between gap-3">
              Recent activity
              <Link href="/activity" className="text-[12px] font-normal">
                See all
              </Link>
            </span>
          </PanelHeader>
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
