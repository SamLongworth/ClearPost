import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isAdmin } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";
import { getShellContext } from "@/lib/tenancy/context";
import { OrgSettingsForm } from "@/modules/settings/OrgSettingsForm";

export const metadata: Metadata = { title: "Organisation settings" };

/** Admins: how long documents are kept, and how confident a reading must be to count as ready. */
export default async function OrganisationSettingsPage() {
  const ctx = await getShellContext();
  if (!isAdmin(ctx.role)) notFound();
  const supabase = await createClient();
  const { data } = await supabase.from("tenant_settings").select("retention_days, auto_ready_confidence").eq("tenant_id", ctx.tenant.id).maybeSingle();
  return (
    <div className="flex max-w-[760px] flex-col gap-5 px-8 py-6">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Organisation settings</h1>
        <p className="m-0 text-muted">These apply to everyone in {ctx.tenant.name}. Every change is recorded in the activity log.</p>
      </div>
      <section aria-label="Settings" className="rounded-panel border border-line bg-surface p-4">
        {data ? (
          <OrgSettingsForm retentionDays={data.retention_days as number} readyConfidence={data.auto_ready_confidence as number} />
        ) : (
          <p className="m-0 text-muted">The settings could not be loaded. Refresh the page to try again.</p>
        )}
      </section>
    </div>
  );
}
