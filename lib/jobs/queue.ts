import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { keepConnectionAlive, revokeConnection, runXeroSync, safeErrorMessage } from "@/lib/xero/connection";
import { defaultCheckDeps, runCheck } from "@/modules/ap/pipeline/check";
import { defaultExtractDeps, runExtract } from "@/modules/ap/pipeline/extract";
import { runIntake } from "@/modules/ap/pipeline/intake";
import { defaultPostDeps, failExhaustedPosting, runPost } from "@/modules/ap/pipeline/post";
import { defaultBankVerifyDeps, failBankVerification, runBankVerify } from "@/modules/ap/pipeline/bankVerify";
import { recheckSupplierInvoices } from "@/modules/ap/pipeline/recheck";
import { defaultEmailJobDeps, runEmailSend } from "@/modules/ap/pipeline/emailSend";
import { retentionModeFromEnv, runRetention } from "@/modules/ap/pipeline/retention";
import { runInboundRetention } from "@/lib/inbound/retention";
import { defaultDeliverDeps, failExhaustedEmail, runDeliver } from "@/lib/email/deliver";
import { londonToday } from "@/lib/format";
import { defaultNotifyDeps, queueNotification, runNotify } from "@/modules/notifications/notify";
import { recordSystemEvent } from "@/lib/audit";
import { typesThatFit } from "./durations";
import { enqueueJob } from "./enqueue";
import { describeUnexpected } from "./errors";
import { decideFailure } from "./policy";

const GENERIC_ERROR = "Unexpected error. See the server logs.";

export type Job = {
  id: string;
  tenant_id: string;
  type: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
};

export const SYNC_INTERVAL_MS = 6 * 60 * 60_000;
export const KEEPALIVE_AFTER_MS = 20 * 24 * 60 * 60_000;

const handlers: Record<string, (service: SupabaseClient, job: Job) => Promise<void>> = {
  "xero.sync": (service, job) => runXeroSync(service, String(job.payload.connectionId)),
  "xero.keepalive": (service, job) => keepConnectionAlive(service, String(job.payload.connectionId)),
  // Offboarding: revoke in Xero, then delete the keys (organisation-level: runs whatever modules are active).
  "xero.revoke": (service, job) => revokeConnection(service, String(job.payload.connectionId)).then(() => undefined),
  "invoice.intake": (service, job) => runIntake(service, String(job.payload.invoiceId), job.tenant_id),
  "invoice.extract": (service, job) => runExtract(service, String(job.payload.invoiceId), job.tenant_id, defaultExtractDeps(service)),
  "invoice.check": (service, job) => runCheck(service, String(job.payload.invoiceId), job.tenant_id, defaultCheckDeps(service)),
  "invoice.post": (service, job) => runPost(service, String(job.payload.invoiceId), job.tenant_id, defaultPostDeps(service)),
  "invoice.retention": async (service, job) => {
    const result = await runRetention(service, job.tenant_id, { mode: retentionModeFromEnv() });
    // Counts only: never invoice contents.
    console.info(`retention ${result.mode} for tenant ${job.tenant_id}: ${result.due.length} due, ${result.deleted} deleted, ${result.kept.length} kept`);
    const inbound = await runInboundRetention(service, job.tenant_id);
    console.info(`inbound retention for tenant ${job.tenant_id}: ${inbound.sendersCleared} sender addresses cleared, ${inbound.codesDeleted} forwarding codes deleted`);
  },
  "email.send": (service, job) => runEmailSend(service, job.payload, job.tenant_id, defaultEmailJobDeps(service)).then(() => undefined),
  "email.deliver": (service, job) => runDeliver(service, String(job.payload.emailId), job.tenant_id, defaultDeliverDeps()).then(() => undefined),
  "notify.send": (service, job) => runNotify(service, job.payload, job.tenant_id, defaultNotifyDeps(service)).then(() => undefined),
  "supplier.bank_recheck": (service, job) =>
    recheckSupplierInvoices(service, job.tenant_id, String(job.payload.supplierId), String(job.payload.cause ?? "recheck"), typeof job.payload.excludeInvoiceId === "string" ? job.payload.excludeInvoiceId : null).then(() => undefined),
  "invoice.bank_verify": (service, job) => runBankVerify(service, String(job.payload.verificationId), job.tenant_id, defaultBankVerifyDeps()),
};

export { enqueueJob };

async function finish(service: SupabaseClient, job: Job, err: unknown | null) {
  if (err === null) {
    await service.from("jobs").update({ status: "succeeded", finished_at: new Date().toISOString(), last_error: null, locked_at: null }).eq("id", job.id);
    return;
  }
  const decision = decideFailure(job, err);
  const message = safeErrorMessage(err);
  // Our own errors carry safe messages. Anything else is logged by type, code and location only, never its message.
  const detail = message === GENERIC_ERROR ? ` [${describeUnexpected(err)}]` : "";
  console.error(`job ${job.id} (${job.type}) failed: ${message}${detail}`);
  await service
    .from("jobs")
    .update(
      decision.status === "dead"
        ? { status: "dead", attempts: decision.attempts, last_error: message, finished_at: new Date().toISOString(), locked_at: null }
        : { status: "queued", attempts: decision.attempts, last_error: message, run_after: decision.runAfter.toISOString(), locked_at: null },
    )
    .eq("id", job.id);
  // A posting that has run out of attempts is failed with a reason, so a person can retry it.
  if (decision.status === "dead" && job.type === "invoice.post") {
    try {
      await failExhaustedPosting(service, String(job.payload.invoiceId), job.tenant_id);
    } catch {
      console.error(`job ${job.id} (invoice.post): could not mark the invoice failed after its last attempt`);
    }
  }
  // An email that could not be delivered after its last attempt is marked failed (shown on the Errors page).
  if (decision.status === "dead" && job.type === "email.deliver") {
    try {
      await failExhaustedEmail(service, String(job.payload.emailId), job.tenant_id);
    } catch {
      console.error(`job ${job.id} (email.deliver): could not mark the email failed after its last attempt`);
    }
  }
  // A bank verification that could not be applied is marked failed, and the checks run anyway.
  if (decision.status === "dead" && job.type === "invoice.bank_verify") {
    try {
      await failBankVerification(service, String(job.payload.verificationId), job.tenant_id);
    } catch {
      console.error(`job ${job.id} (invoice.bank_verify): could not mark the verification failed after its last attempt`);
    }
  }
}

/**
 * Claims and runs due jobs until none are left or the time budget is spent. With `endsAt` (when the function
 * running it is stopped), it claims one job at a time and only kinds of job that can finish before then
 * (lib/jobs/durations.ts), so no job is killed halfway.
 */
export async function runWorker(
  service: SupabaseClient,
  options: { workerId: string; budgetMs: number; batch?: number; endsAt?: number },
): Promise<{ processed: number }> {
  const deadline = Date.now() + options.budgetMs;
  const allTypes = Object.keys(handlers);
  let processed = 0;
  while (Date.now() < deadline) {
    const types = options.endsAt === undefined ? null : typesThatFit(options.endsAt - Date.now(), allTypes);
    if (types !== null && types.length === 0) break;
    const { data, error } = await service.rpc("claim_jobs", {
      p_worker: options.workerId,
      p_limit: options.endsAt === undefined ? (options.batch ?? 3) : 1,
      ...(types === null ? {} : { p_types: types }),
    });
    if (error) throw new Error("Could not claim jobs.");
    const jobs = (data ?? []) as Job[];
    if (jobs.length === 0) break;
    for (const job of jobs) {
      const handler = handlers[job.type];
      try {
        if (!handler) throw new Error(`No handler for job type ${job.type}.`);
        await handler(service, job);
        await finish(service, job, null);
      } catch (err) {
        await finish(service, job, err);
      }
      processed++;
    }
  }
  return { processed };
}

/** Enqueues periodic work: a sync every SYNC_INTERVAL_MS, and a keepalive for quiet connections. */
export async function scheduleDueWork(service: SupabaseClient, now: Date = new Date()): Promise<void> {
  const { data: connections, error } = await service
    .from("connections")
    .select("id, tenant_id, last_synced_at, rate_limited_until")
    .eq("provider", "xero")
    .eq("status", "connected");
  if (error) throw new Error("Could not list connections.");
  // Accounts payable work is queued only for organisations that have the module today; for the others it would
  // be held and pile up, then all run at once on reactivation (review Tier 2, T2.3).
  const { data: live, error: liveError } = await service.rpc("live_module_tenants", { p_module: "ap" });
  if (liveError) throw new Error("Could not list the organisations with accounts payable.");
  const hasAp = new Set(((live ?? []) as string[]).map(String));

  const bucket = Math.floor(now.getTime() / SYNC_INTERVAL_MS);
  for (const c of connections ?? []) {
    if (!hasAp.has(c.tenant_id as string)) continue;
    const last = c.last_synced_at ? new Date(c.last_synced_at).getTime() : 0;
    if (now.getTime() - last < SYNC_INTERVAL_MS) continue;
    const pausedUntil = c.rate_limited_until ? new Date(c.rate_limited_until) : null;
    await enqueueJob(service, {
      tenantId: c.tenant_id,
      type: "xero.sync",
      payload: { connectionId: c.id },
      idempotencyKey: `xero.sync:${c.id}:${bucket}`,
      runAfter: pausedUntil && pausedUntil > now ? pausedUntil : now,
    });
  }

  // Safety net: an uploaded invoice whose intake job never ran (for example the server stopped
  // between saving it and queueing the job) is queued again after ten minutes.
  const stuckBefore = new Date(now.getTime() - 10 * 60_000).toISOString();
  // Oldest first, a page at a time, so a backlog can never hide newer invoices from the sweep.
  const stuck: { id: string; tenant_id: string }[] = [];
  for (let from = 0; from < STUCK_SWEEP_MAX; from += 100) {
    const { data, error: stuckError } = await service
      .from("invoices")
      .select("id, tenant_id")
      .eq("status", "received")
      // With or without a hash: intake can fail after recording it (review Tier 2, T2.7).
      .not("file_path", "is", null)
      .lt("created_at", stuckBefore)
      .order("created_at")
      .order("id")
      .range(from, from + 99);
    if (stuckError || !data?.length) break;
    stuck.push(...(data as { id: string; tenant_id: string }[]));
    if (data.length < 100) break;
  }
  for (const inv of stuck) {
    if (!hasAp.has(inv.tenant_id)) continue;
    await enqueueJob(service, {
      tenantId: inv.tenant_id,
      type: "invoice.intake",
      payload: { invoiceId: inv.id },
      idempotencyKey: `invoice.intake:${inv.id}:retry:${Math.floor(now.getTime() / 3_600_000)}`,
    });
  }

  await handleStuckExtractions(service, now);

  // File retention, once a day per tenant (dry run unless RETENTION_MODE=delete).
  const { data: tenants } = await service.from("tenants").select("id").limit(10_000);
  const retentionDay = Math.floor(now.getTime() / 86_400_000);
  for (const t of tenants ?? []) {
    await enqueueJob(service, { tenantId: t.id as string, type: "invoice.retention", payload: {}, idempotencyKey: `invoice.retention:${t.id}:${retentionDay}` });
    // The morning digest of invoices waiting for approval (stage D), once per London day. The job sends
    // nothing when nothing is waiting, or to anyone who turned it off. Accounts payable only.
    if (!hasAp.has(t.id as string)) continue;
    const day = londonToday(now);
    await queueNotification(service, { tenantId: t.id as string, kind: "approval_digest", key: day });
  }

  const staleBefore = new Date(now.getTime() - KEEPALIVE_AFTER_MS).toISOString();
  const { data: aging } = await service
    .from("connection_secrets")
    .select("connection_id, tenant_id")
    .lt("refresh_token_issued_at", staleBefore);
  const day = Math.floor(now.getTime() / 86_400_000);
  for (const s of aging ?? []) {
    await enqueueJob(service, {
      tenantId: s.tenant_id,
      type: "xero.keepalive",
      payload: { connectionId: s.connection_id },
      idempotencyKey: `xero.keepalive:${s.connection_id}:${day}`,
    });
  }
}

/** The most stuck invoices one sweep looks at (in pages of 100, oldest first). */
export const STUCK_SWEEP_MAX = 1_000;

export const STUCK_EXTRACTION_REASON = "Could not be read after several attempts. Check the document, or upload a clearer copy.";

/**
 * Safety net for extraction. An invoice still `extracting` after 30 minutes either lost its job (queue it
 * again; if it was already read, the retry only applies the stored reading and costs nothing) or its job
 * used up its attempts (stop: send it to review with a reason). It is never queued again after its job
 * has died, so a document that cannot be read or stored cannot cause a paid loop. Paid calls per invoice
 * are also capped in the extract stage itself (MAX_PAID_CALLS_PER_INVOICE).
 */
export async function handleStuckExtractions(service: SupabaseClient, now: Date = new Date()): Promise<void> {
  const before = new Date(now.getTime() - 30 * 60_000).toISOString();
  // Oldest first, a page at a time, so invoices whose jobs are still running can never crowd others out.
  const stuck: { id: string; tenant_id: string }[] = [];
  for (let from = 0; from < STUCK_SWEEP_MAX; from += 100) {
    const { data, error } = await service.from("invoices").select("id, tenant_id").eq("status", "extracting").lt("updated_at", before).order("updated_at").order("id").range(from, from + 99);
    if (error || !data?.length) break;
    stuck.push(...(data as { id: string; tenant_id: string }[]));
    if (data.length < 100) break;
  }
  for (const inv of stuck) {
    const { data: jobs, error } = await service
      .from("jobs")
      .select("status")
      .eq("tenant_id", inv.tenant_id)
      .eq("type", "invoice.extract")
      .eq("payload->>invoiceId", inv.id);
    if (error) continue; // try again on the next sweep
    const statuses = (jobs ?? []).map((j) => j.status as string);
    if (statuses.some((s) => s === "queued" || s === "running")) continue; // still being worked on
    if (statuses.includes("dead")) {
      await service.from("invoices").update({ status: "needs_review", error: STUCK_EXTRACTION_REASON }).eq("id", inv.id).eq("tenant_id", inv.tenant_id);
      await recordSystemEvent(service, { tenantId: inv.tenant_id, invoiceId: inv.id, type: "invoice.extraction_failed", detail: { summary: STUCK_EXTRACTION_REASON } });
      continue;
    }
    await enqueueJob(service, {
      tenantId: inv.tenant_id,
      type: "invoice.extract",
      payload: { invoiceId: inv.id },
      idempotencyKey: `invoice.extract:${inv.id}:retry:${Math.floor(now.getTime() / 3_600_000)}`,
    });
  }
}
