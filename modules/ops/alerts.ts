import type { SupabaseClient } from "@supabase/supabase-js";
import { parseCap } from "@/lib/ai/spend";
import { deliverViaPostmark, postmarkConfigFromEnv, type PostmarkConfig } from "@/lib/email/postmark";
import { londonToday } from "@/lib/format";

/*
  Operator alerts and the daily summary (stage F; docs/monitoring.md). On every scheduled worker run, Clearpost
  looks at the whole service and emails the operator (OPERATOR_ALERT_EMAIL, through Postmark) when:
    - background jobs stopped after their last attempt (dead jobs) in the last 24 hours;
    - a Xero connection needs reconnecting;
    - AI spend in the last 24 hours reached 80% of the overall or an organisation's limit;
    - notification emails could not be sent;
    - work has been waiting in the queue longer than the worker's schedule allows;
  plus one summary each morning (from 07:00 London). Each alert is sent once (ops_alerts, unique key); a new
  occurrence makes a new key. Contents are counts and organisation names only: never invoice contents, people's
  details, bank details or keys. Without Postmark or an address, the alert is written to the server log instead.
*/

export type OpsState = {
  now: Date;
  deadJobs: { count: number; latestAt: string | null; byType: Record<string, number> };
  reauth: { tenant: string; connectionId: string }[];
  spend: { globalUsd: number; globalCapUsd: number | null; tenantCapUsd: number | null; tenants: { tenant: string; usd: number }[] };
  emailsFailed: { count: number; latestAt: string | null };
  queue: { waiting: number; oldestDueAt: string | null };
  day: { received: number; posted: number; postingFailed: number; emailsIn: number; emailsDropped: number; organisations: number };
};

export type OpsAlert = { key: string; kind: "dead_jobs" | "xero_reauth" | "ai_spend" | "emails_failed" | "queue_stuck" | "daily_summary"; subject: string; text: string };

const minute = (iso: string) => iso.slice(0, 16);
const usd = (n: number) => `$${n.toFixed(2)}`;
const FOOTER = "\n\nClearpost operator alert. Counts and organisation names only. Details are under Settings > Errors in each organisation, and in the server logs.\n";

/** Pure: which alerts the state calls for. `staleMinutes` is how long work may wait in the queue. */
export function decideAlerts(s: OpsState, staleMinutes: number): OpsAlert[] {
  const out: OpsAlert[] = [];
  const day = londonToday(s.now);
  if (s.deadJobs.count > 0 && s.deadJobs.latestAt) {
    const kinds = Object.entries(s.deadJobs.byType).map(([t, n]) => `${t}: ${n}`).join(", ");
    out.push({ key: `dead_jobs:${minute(s.deadJobs.latestAt)}`, kind: "dead_jobs", subject: `Clearpost: ${s.deadJobs.count} background job${s.deadJobs.count === 1 ? "" : "s"} stopped`, text: `In the last 24 hours, ${s.deadJobs.count} background job${s.deadJobs.count === 1 ? "" : "s"} stopped after their last attempt (${kinds}).${FOOTER}` });
  }
  if (s.reauth.length) {
    out.push({ key: `xero_reauth:${day}:${s.reauth.map((r) => r.connectionId).sort().join(",")}`.slice(0, 200), kind: "xero_reauth", subject: `Clearpost: ${s.reauth.length} Xero connection${s.reauth.length === 1 ? "" : "s"} need reconnecting`, text: `These organisations' Xero connections need an admin to reconnect them: ${s.reauth.map((r) => r.tenant).join(", ")}. Their admins have been emailed too.${FOOTER}` });
  }
  const hot: string[] = [];
  if (s.spend.globalCapUsd && s.spend.globalUsd >= 0.8 * s.spend.globalCapUsd) hot.push(`overall ${usd(s.spend.globalUsd)} of ${usd(s.spend.globalCapUsd)}`);
  if (s.spend.tenantCapUsd) for (const t of s.spend.tenants) if (t.usd >= 0.8 * s.spend.tenantCapUsd) hot.push(`${t.tenant} ${usd(t.usd)} of ${usd(s.spend.tenantCapUsd)}`);
  if (hot.length) {
    out.push({ key: `ai_spend:${day}:${hot.length}`, kind: "ai_spend", subject: "Clearpost: AI spend near its limit", text: `AI spend in the last 24 hours has reached 80% of a limit: ${hot.join("; ")}. At the limit, reading pauses (nothing is lost) until spend falls or the limit is raised.${FOOTER}` });
  }
  if (s.emailsFailed.count > 0 && s.emailsFailed.latestAt) {
    out.push({ key: `emails_failed:${minute(s.emailsFailed.latestAt)}`, kind: "emails_failed", subject: `Clearpost: ${s.emailsFailed.count} email${s.emailsFailed.count === 1 ? "" : "s"} could not be sent`, text: `In the last 24 hours, ${s.emailsFailed.count} notification email${s.emailsFailed.count === 1 ? "" : "s"} could not be sent.${FOOTER}` });
  }
  if (s.queue.oldestDueAt && s.now.getTime() - new Date(s.queue.oldestDueAt).getTime() > staleMinutes * 60_000) {
    out.push({ key: `queue_stuck:${s.now.toISOString().slice(0, 13)}`, kind: "queue_stuck", subject: "Clearpost: work is waiting in the queue", text: `${s.queue.waiting} job${s.queue.waiting === 1 ? " is" : "s are"} waiting, the oldest due since ${minute(s.queue.oldestDueAt)} UTC. The worker may not be running often enough.${FOOTER}` });
  }
  return out;
}

/** Pure: the morning summary, once per London day from 07:00 London. */
export function dailySummary(s: OpsState): OpsAlert | null {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(s.now));
  if (hour < 7) return null;
  const d = s.day;
  const lines = [
    `Last 24 hours, across ${d.organisations} organisation${d.organisations === 1 ? "" : "s"}:`,
    `- Invoices received: ${d.received}; posted to Xero: ${d.posted}; posting failed: ${d.postingFailed}`,
    `- Emails received: ${d.emailsIn}; dropped (limits, not invoices, duplicates): ${d.emailsDropped}`,
    `- AI spend: ${usd(s.spend.globalUsd)}${s.spend.globalCapUsd ? ` of ${usd(s.spend.globalCapUsd)}` : ""}`,
    `- Background jobs stopped: ${s.deadJobs.count}; notification emails not sent: ${s.emailsFailed.count}`,
    `- Waiting in the queue now: ${s.queue.waiting}`,
    `- Xero connections needing reconnection: ${s.reauth.length}`,
  ];
  return { key: `daily_summary:${londonToday(s.now)}`, kind: "daily_summary", subject: `Clearpost daily summary, ${londonToday(s.now)}`, text: `${lines.join("\n")}\n\nClearpost operator summary. Counts only.\n` };
}

const count = async (q: PromiseLike<{ count: number | null; error: unknown }>) => {
  const r = await q;
  if (r.error) throw new Error("Could not read the operator counts.");
  return r.count ?? 0;
};

/** Reads the whole service's state (service role), counts and names only. */
export async function gatherOps(service: SupabaseClient, now: Date, env: Record<string, string | undefined> = process.env): Promise<OpsState> {
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const head = { count: "exact" as const, head: true };
  const [dead, conns, calls, failedEmails, backlog, , tenants] = await Promise.all([
    service.from("jobs").select("type, finished_at").eq("status", "dead").gte("finished_at", since).order("finished_at", { ascending: false }).limit(1000),
    service.from("connections").select("id, tenant_id").eq("status", "needs_reauth"),
    service.from("ai_calls").select("tenant_id, cost_usd").gte("created_at", since).limit(50_000),
    service.from("email_outbox").select("created_at").eq("state", "failed").gte("created_at", since).order("created_at", { ascending: false }).limit(1000),
    // What the worker could run now: held jobs (a module switched off) are not waiting work (review Tier 2, T2.2).
    service.rpc("ops_queue_backlog"),
    Promise.resolve(null),
    service.from("tenants").select("id, name").limit(10_000),
  ]);
  const nameOf = new Map(((tenants.data ?? []) as { id: string; name: string }[]).map((t) => [t.id, t.name]));
  const byType: Record<string, number> = {};
  for (const j of (dead.data ?? []) as { type: string }[]) byType[j.type] = (byType[j.type] ?? 0) + 1;
  const perTenant = new Map<string, number>();
  let globalUsd = 0;
  for (const c of (calls.data ?? []) as { tenant_id: string; cost_usd: number | string }[]) {
    const v = Number(c.cost_usd);
    globalUsd += v;
    perTenant.set(c.tenant_id, (perTenant.get(c.tenant_id) ?? 0) + v);
  }
  const [received, posted, postingFailed, emailsIn, emailsDropped] = await Promise.all([
    count(service.from("invoices").select("id", head).gte("received_at", since).is("discarded_at", null)),
    count(service.from("invoices").select("id", head).gte("posted_at", since)),
    count(service.from("invoice_events").select("id", head).eq("event_type", "invoice.posting_failed").gte("created_at", since)),
    count(service.from("inbound_messages").select("id", head).gte("received_at", since)),
    count(service.from("inbound_messages").select("id", head).gte("received_at", since).in("status", ["ignored", "too_large", "too_many_attachments", "rate_limited", "duplicate"])),
  ]);
  return {
    now,
    deadJobs: { count: (dead.data ?? []).length, latestAt: ((dead.data ?? [])[0] as { finished_at?: string } | undefined)?.finished_at ?? null, byType },
    reauth: ((conns.data ?? []) as { id: string; tenant_id: string }[]).map((c) => ({ tenant: nameOf.get(c.tenant_id) ?? "an organisation", connectionId: c.id })),
    spend: {
      globalUsd: Math.round(globalUsd * 100) / 100,
      globalCapUsd: parseCap(env.AI_SPEND_CAP_USD),
      tenantCapUsd: parseCap(env.AI_TENANT_SPEND_CAP_USD),
      tenants: [...perTenant.entries()].map(([id, v]) => ({ tenant: nameOf.get(id) ?? "an organisation", usd: Math.round(v * 100) / 100 })),
    },
    emailsFailed: { count: (failedEmails.data ?? []).length, latestAt: ((failedEmails.data ?? [])[0] as { created_at?: string } | undefined)?.created_at ?? null },
    queue: (() => {
      const row = ((backlog.data ?? []) as { waiting: number | string; oldest_due: string | null }[])[0];
      return { waiting: Number(row?.waiting ?? 0), oldestDueAt: row?.oldest_due ?? null };
    })(),
    day: { received, posted, postingFailed, emailsIn, emailsDropped, organisations: nameOf.size },
  };
}

export type OpsDeps = {
  now: () => Date;
  operatorEmail: string | null;
  /** Postmark settings when real sending is on; null logs alerts to the server instead. */
  postmark: PostmarkConfig | null;
  staleMinutes: number;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
};

const ADDRESS = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;

export function defaultOpsDeps(env: Record<string, string | undefined> = process.env): OpsDeps {
  const to = env.OPERATOR_ALERT_EMAIL?.trim() ?? "";
  const stale = Number(env.WORKER_STALE_MINUTES);
  return {
    now: () => new Date(),
    operatorEmail: ADDRESS.test(to) ? to : null,
    postmark: (env.EMAIL_TRANSPORT ?? "").trim() === "postmark" ? postmarkConfigFromEnv(env) : null,
    staleMinutes: Number.isInteger(stale) && stale > 0 ? stale : env.CLEARPOST_ENV === "production" ? 30 : 26 * 60,
    env,
  };
}

/** Gathers, decides, and sends each new alert once. Returns what was sent or logged. */
export async function runOpsChecks(service: SupabaseClient, deps: OpsDeps): Promise<{ key: string; state: "sent" | "logged" | "failed" }[]> {
  const state = await gatherOps(service, deps.now(), deps.env);
  const alerts = [...decideAlerts(state, deps.staleMinutes), ...[dailySummary(state)].filter((a): a is OpsAlert => a !== null)];
  const done: { key: string; state: "sent" | "logged" | "failed" }[] = [];
  for (const a of alerts) {
    // Claim the key first: an alert already sent (or being sent by another run) is skipped.
    const { data: claimed, error } = await service.from("ops_alerts").upsert({ key: a.key, kind: a.kind, state: "logged" }, { onConflict: "key", ignoreDuplicates: true }).select("id");
    if (error) throw new Error("Could not record the operator alert.");
    if (!claimed?.length) continue;
    let outcome: "sent" | "logged" | "failed" = "logged";
    let reason: string | null = null;
    if (deps.postmark && deps.operatorEmail) {
      const r = await deliverViaPostmark(deps.postmark, { to: deps.operatorEmail, subject: a.subject, text: a.text, tag: `ops_${a.kind}` }, deps.fetchImpl);
      outcome = r.kind === "sent" ? "sent" : "failed";
      reason = r.kind === "sent" ? null : r.reason.slice(0, 300);
    } else {
      console.info(`[ops] ${a.subject} (not emailed: set EMAIL_TRANSPORT=postmark and OPERATOR_ALERT_EMAIL)`);
    }
    await service.from("ops_alerts").update({ state: outcome, error: reason }).eq("key", a.key);
    done.push({ key: a.key, state: outcome });
  }
  return done;
}
