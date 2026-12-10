import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getShellContext } from "@/lib/tenancy/context";
import { Button } from "@/components/ui/Button";
import { setNotification } from "@/modules/notifications/actions";
import { KIND_ROLES, NOTIFICATION_KINDS, type NotificationKind } from "@/modules/notifications/notify";

export const metadata: Metadata = { title: "Notifications" };

const TEXT: Record<NotificationKind, { title: string; when: string }> = {
  invoice_assigned: { title: "Assigned to you", when: "When someone assigns an invoice to you to review." },
  approval_digest: { title: "Daily digest", when: "Each morning, how many invoices are waiting for approval (counts only). Not sent when nothing is waiting." },
  posting_failed: { title: "Posting to Xero failed", when: "When an approved invoice could not be posted to Xero." },
  xero_reconnect: { title: "Reconnect Xero", when: "When Clearpost loses its connection to Xero and an admin needs to reconnect it." },
  xero_bank_change: { title: "Bank details changed in Xero", when: "When a supplier's bank details change in Xero, so the change can be checked with the supplier." },
};

/** Each staff member's own email settings. Emails carry the invoice number, supplier and a link: never amounts or bank details. */
export default async function NotificationsPage() {
  const ctx = await getShellContext();
  const supabase = await createClient();
  const { data } = await supabase.from("notification_preferences").select("kind, enabled").eq("tenant_id", ctx.tenant.id).eq("user_id", ctx.user.id);
  const off = new Set((data ?? []).filter((r) => r.enabled === false).map((r) => r.kind as string));
  const mine = NOTIFICATION_KINDS.filter((k) => (KIND_ROLES[k] as string[]).includes(ctx.role));

  return (
    <div className="flex max-w-[760px] flex-col gap-5 px-8 py-6">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Notifications</h1>
        <p className="m-0 text-muted">
          Which emails you get from Clearpost for {ctx.tenant.name}. They show the invoice number and supplier and link to the page in Clearpost: never amounts,
          bank details or documents. Emails about department approval requests you sent are always sent.
        </p>
      </div>
      {mine.length === 0 ? (
        <p className="m-0 rounded-panel border border-line bg-surface px-4 py-3 text-muted">Your role does not receive any of these emails.</p>
      ) : (
        <ul className="m-0 list-none rounded-panel border border-line bg-surface p-0" aria-label="Email notifications">
          {mine.map((k) => {
            const on = !off.has(k);
            return (
              <li key={k} className="flex items-center gap-4 border-t border-divider px-4 py-3 first:border-t-0">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-medium">{TEXT[k].title}</span>
                  <span className="text-[12px] text-muted">{TEXT[k].when}</span>
                </div>
                <span className="w-8 text-[12px] font-medium" data-testid={`state-${k}`}>{on ? "On" : "Off"}</span>
                <form action={setNotification}>
                  <input type="hidden" name="kind" value={k} />
                  {!on && <input type="hidden" name="enabled" value="on" />}
                  <Button type="submit" size="sm" aria-label={`${on ? "Turn off" : "Turn on"}: ${TEXT[k].title}`}>
                    {on ? "Turn off" : "Turn on"}
                  </Button>
                </form>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
