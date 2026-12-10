import type { SupabaseClient } from "@supabase/supabase-js";

/** Adds a job unless one with the same idempotency key already exists for the tenant. */
export async function enqueueJob(
  service: SupabaseClient,
  job: { tenantId: string; type: string; payload: Record<string, unknown>; idempotencyKey: string; runAfter?: Date },
): Promise<void> {
  const { error } = await service.from("jobs").upsert(
    {
      tenant_id: job.tenantId,
      type: job.type,
      payload: job.payload,
      idempotency_key: job.idempotencyKey,
      run_after: (job.runAfter ?? new Date()).toISOString(),
    },
    { onConflict: "tenant_id,idempotency_key", ignoreDuplicates: true },
  );
  if (error) throw new Error(`Could not enqueue ${job.type}.`);
}
