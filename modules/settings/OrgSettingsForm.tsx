"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { saveOrgSettings, type OrgSettingsState } from "./actions";
import { CONFIDENCE_RANGE, RETENTION_RANGE } from "./orgSettings";

export function OrgSettingsForm({ retentionDays, readyConfidence }: { retentionDays: number; readyConfidence: number }) {
  const [state, action, pending] = useActionState<OrgSettingsState, FormData>(saveOrgSettings, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field
        label="Keep invoice documents for (days after posting or rejection)"
        hint={`${RETENTION_RANGE.min} to ${RETENTION_RANGE.max}. The PDF or image is then deleted; the invoice's details and audit trail are kept, and Xero keeps its own copy attached to the bill.`}
      >
        <Input name="retentionDays" type="number" inputMode="numeric" min={RETENTION_RANGE.min} max={RETENTION_RANGE.max} required defaultValue={retentionDays} className="w-28 tabular-nums" />
      </Field>
      <Field
        label="Coding confidence needed for Ready to post (%)"
        hint={`${CONFIDENCE_RANGE.min} to ${CONFIDENCE_RANGE.max}. An invoice is marked Ready to post only when every check passes and Clearpost is at least this confident in the nominal code it suggested; otherwise it stops at Check coding. Lower means fewer invoices stop there. It never skips approval.`}
      >
        <Input name="readyConfidence" type="number" inputMode="numeric" min={CONFIDENCE_RANGE.min} max={CONFIDENCE_RANGE.max} required defaultValue={readyConfidence} className="w-28 tabular-nums" />
      </Field>
      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving" : "Save settings"}
        </Button>
        <span role="status" className={state.error ? "text-flagged-fg" : "text-ready-fg"}>
          {state.error ?? state.ok ?? ""}
        </span>
      </div>
    </form>
  );
}
