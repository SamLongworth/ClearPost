import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appBase, invoiceLink, pageLink } from "@/lib/email/links";
import { sendEmail, transportFromEnv } from "@/lib/email/send";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { PersistenceError } from "@/lib/jobs/errors";

/*
  Stage D notifications (docs/notifications.md). Something happens (an invoice is assigned, a posting fails,
  Xero needs reconnecting, a supplier's bank details change in Xero, the morning digest is due), a
  notify.send job is queued, and this decides who gets an email and sends it through lib/email/send.ts.

  - Who: the assignee (not when they assigned it to themselves); admins and approvers for a failed posting and
    the digest; admins for Xero reconnection and bank changes. Only current members with that role, and only
    if they have not turned that kind of email off (notification_preferences; no row means on).
  - What: fixed templates. Invoice emails carry the invoice number, the supplier's name and one link; the
    digest carries counts only. Never amounts, bank details, document content or Xero's error text.
  - Once only: each email has a dedupe key (event and recipient), so a job that runs twice sends nothing new.
*/

export const NOTIFICATION_KINDS = ["invoice_assigned", "posting_failed", "approval_digest", "xero_reconnect", "xero_bank_change"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Which roles may receive each kind (and see its switch in Settings > Notifications). */
export const KIND_ROLES: Record<NotificationKind, ("admin" | "approver")[]> = {
  invoice_assigned: ["admin", "approver"],
  posting_failed: ["admin", "approver"],
  approval_digest: ["admin", "approver"],
  xero_reconnect: ["admin"],
  xero_bank_change: ["admin"],
};

export type NotifyDeps = { base: string; addressOf: (userId: string) => Promise<string | null> };

export function defaultNotifyDeps(service: SupabaseClient): NotifyDeps {
  return {
    base: appBase(),
    addressOf: async (userId) => {
      const { data, error } = await service.auth.admin.getUserById(userId);
      if (error) throw new Error("Could not look up the recipient.");
      return data.user?.email ?? null;
    },
  };
}

type Payload = Record<string, unknown>;

/** Queues a notification. `key` makes it once-only per event (for example the invoice id and a time). */
export async function queueNotification(service: SupabaseClient, n: { tenantId: string; kind: NotificationKind; key: string; payload?: Payload }): Promise<void> {
  await enqueueJob(service, { tenantId: n.tenantId, type: "notify.send", payload: { kind: n.kind, key: n.key, ...(n.payload ?? {}) }, idempotencyKey: `notify:${n.kind}:${n.key}`.slice(0, 200) });
}

/** Current members with one of the roles who have not turned this kind off. */
export async function recipients(service: SupabaseClient, tenantId: string, kind: NotificationKind, only?: string): Promise<string[]> {
  let q = service.from("memberships").select("user_id").eq("tenant_id", tenantId).in("role", KIND_ROLES[kind]);
  if (only) q = q.eq("user_id", only);
  const [{ data: members, error }, { data: off, error: offError }] = await Promise.all([
    q,
    service.from("notification_preferences").select("user_id").eq("tenant_id", tenantId).eq("kind", kind).eq("enabled", false),
  ]);
  if (error) throw new PersistenceError("the members", error.code, "load");
  if (offError) throw new PersistenceError("notification settings", offError.code, "load");
  const optedOut = new Set((off ?? []).map((r) => r.user_id as string));
  return (members ?? []).map((m) => m.user_id as string).filter((id) => !optedOut.has(id)).sort();
}

async function orgName(service: SupabaseClient, tenantId: string): Promise<string> {
  const { data, error } = await service.from("tenants").select("name").eq("id", tenantId).single();
  if (error || !data) throw new PersistenceError("the organisation", error?.code, "load");
  return data.name as string;
}

/** Only the invoice number and the supplier's name are ever read for an email. */
async function invoiceFacts(service: SupabaseClient, tenantId: string, invoiceId: string) {
  const { data, error } = await service.from("invoices").select("invoice_number, supplier_name_raw, supplier_id").eq("id", invoiceId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw new PersistenceError("the invoice", error.code, "load");
  if (!data) return null;
  return { invoiceNumber: data.invoice_number as string | null, supplier: await emailSupplierName(service, tenantId, data.supplier_id as string | null, data.supplier_name_raw as string | null) };
}

/**
 * The supplier's name for an email: the name in the organisation's own Xero when the invoice is matched to a
 * supplier, otherwise the name as read off the document. Either way the template removes anything link-like
 * (lib/email/templates.ts, documentText; security review, finding 9).
 */
export async function emailSupplierName(service: SupabaseClient, tenantId: string, supplierId: string | null, raw: string | null): Promise<string | null> {
  if (!supplierId) return raw;
  const { data } = await service.from("suppliers").select("name").eq("id", supplierId).eq("tenant_id", tenantId).maybeSingle();
  const name = (data as { name?: unknown } | null)?.name;
  return typeof name === "string" && name.trim() ? name : raw;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);

/** The notify.send job. Returns how many emails were recorded (0 when nobody should get one). */
export async function runNotify(service: SupabaseClient, payload: Payload, tenantId: string, deps: NotifyDeps): Promise<number> {
  const kind = payload.kind as NotificationKind;
  if (!NOTIFICATION_KINDS.includes(kind)) return 0;
  const key = String(payload.key ?? "");
  const transport = transportFromEnv(); // a misconfigured transport fails the job visibly, before anything else
  let sent = 0;
  const send = async (userId: string, build: (address: string) => Parameters<typeof sendEmail>[1]) => {
    const address = await deps.addressOf(userId);
    if (!address) return;
    await sendEmail(service, build(address), transport);
    sent++;
  };
  const common = (userId: string, address: string, invoiceId: string | null) => ({
    tenantId,
    to: { userId, address },
    invoiceId,
    requestId: null,
    base: deps.base,
    dedupeKey: `${kind}:${key}:${userId}`.slice(0, 200),
  });

  switch (kind) {
    case "invoice_assigned": {
      const invoiceId = id(payload.invoiceId);
      const assignee = id(payload.assigneeId);
      if (!invoiceId || !assignee || assignee === payload.actorId) return 0;
      const facts = await invoiceFacts(service, tenantId, invoiceId);
      if (!facts) return 0;
      for (const u of await recipients(service, tenantId, kind, assignee)) {
        await send(u, (address) => ({ ...common(u, address, invoiceId), template: "invoice_assigned", data: { ...facts, link: invoiceLink(deps.base, invoiceId) } }));
      }
      return sent;
    }
    case "posting_failed": {
      const invoiceId = id(payload.invoiceId);
      if (!invoiceId) return 0;
      const facts = await invoiceFacts(service, tenantId, invoiceId);
      if (!facts) return 0;
      for (const u of await recipients(service, tenantId, kind)) {
        await send(u, (address) => ({ ...common(u, address, invoiceId), template: "posting_failed", data: { ...facts, link: invoiceLink(deps.base, invoiceId) } }));
      }
      return sent;
    }
    case "xero_reconnect": {
      const name = await orgName(service, tenantId);
      for (const u of await recipients(service, tenantId, kind)) {
        await send(u, (address) => ({ ...common(u, address, null), template: "xero_reconnect", data: { orgName: name, link: pageLink(deps.base, "connections/xero") } }));
      }
      return sent;
    }
    case "xero_bank_change": {
      const supplierId = id(payload.supplierId);
      if (!supplierId) return 0;
      const { data: sup, error } = await service.from("suppliers").select("name").eq("id", supplierId).eq("tenant_id", tenantId).maybeSingle();
      if (error) throw new PersistenceError("the supplier", error.code, "load");
      if (!sup) return 0;
      const name = await orgName(service, tenantId);
      for (const u of await recipients(service, tenantId, kind)) {
        await send(u, (address) => ({ ...common(u, address, null), template: "xero_bank_change", data: { orgName: name, supplier: sup.name as string, link: pageLink(deps.base, "suppliers") } }));
      }
      return sent;
    }
    case "approval_digest": {
      const base = () => service.from("invoices").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).is("discarded_at", null);
      const [waiting, flagged] = await Promise.all([base().in("status", ["needs_review", "ready", "flagged"]), base().eq("status", "flagged")]);
      if (waiting.error || flagged.error) throw new PersistenceError("the queue counts", (waiting.error ?? flagged.error)?.code, "load");
      if (!waiting.count) return 0; // nothing waiting: no email
      const name = await orgName(service, tenantId);
      for (const u of await recipients(service, tenantId, kind)) {
        await send(u, (address) => ({ ...common(u, address, null), template: "approval_digest", data: { orgName: name, waiting: waiting.count ?? 0, flagged: flagged.count ?? 0, link: pageLink(deps.base, "review-queue") } }));
      }
      return sent;
    }
  }
  return 0;
}
