import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PersistenceError } from "@/lib/jobs/errors";

/*
  What email intake keeps, and for how long (docs/inbound-email.md, "What is kept and for how long"):
    - subject, message text and headers: never stored;
    - attachments that are not accepted (wrong type, too large, over a limit): never stored;
    - attachments the reading flow says are not invoices: kept 30 days so an admin can restore them, then deleted
      by the invoice retention job (modules/ap/pipeline/retention.ts, DROPPED_KEEP_DAYS), whatever RETENTION_MODE;
    - the sender's address on the inbound log: cleared after SENDER_DAYS;
    - Gmail forwarding confirmation codes: deleted after CODE_DAYS.
  Runs in the daily retention job, for one tenant at a time. Unlike invoice files, this is not affected by
  RETENTION_MODE: it removes no invoice and no audit record, only these short-lived details.
*/

export const SENDER_DAYS = 30;
export const CODE_DAYS = 7;
const DAY = 86_400_000;

export async function runInboundRetention(service: SupabaseClient, tenantId: string, now: Date = new Date()): Promise<{ sendersCleared: number; codesDeleted: number }> {
  const senderCutoff = new Date(now.getTime() - SENDER_DAYS * DAY).toISOString();
  const codeCutoff = new Date(now.getTime() - CODE_DAYS * DAY).toISOString();
  const { data: cleared, error: clearError } = await service
    .from("inbound_messages")
    .update({ from_address: null, sender_cleared_at: now.toISOString() })
    .eq("tenant_id", tenantId)
    .lt("received_at", senderCutoff)
    .not("from_address", "is", null)
    .select("id");
  if (clearError) throw new PersistenceError("inbound sender addresses", clearError.code);
  const { data: deleted, error: codeError } = await service.from("inbound_forwarding_codes").delete().eq("tenant_id", tenantId).lt("received_at", codeCutoff).select("id");
  if (codeError) throw new PersistenceError("forwarding codes", codeError.code);
  return { sendersCleared: cleared?.length ?? 0, codesDeleted: deleted?.length ?? 0 };
}
