"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { saveCoding, type CodingState } from "../actions";

type Option = { value: string; label: string };

const selectClass = "h-(--h-button) rounded-control border border-line-strong bg-surface px-2 text-ink disabled:bg-surface-subtle disabled:text-muted";

export function CodingForm(props: {
  invoiceId: string;
  editable: boolean;
  nominal: string | null;
  nominals: Option[];
  reason: string | null;
  taxType: string | null;
  taxTypes: Option[];
  costCentre: string | null;
  costCentres: Option[];
}) {
  const [state, action, pending] = useActionState<CodingState, FormData>(saveCoding, {});
  const off = !props.editable || pending;
  return (
    <form action={action} className="flex flex-col gap-3 rounded-panel border border-line bg-surface px-4 py-3.5" aria-label="Coding">
      <h2 className="m-0 text-[13px] font-semibold">Coding</h2>
      <input type="hidden" name="invoiceId" value={props.invoiceId} />
      <label className="flex flex-col gap-1 text-muted">
        Nominal code
        <select name="nominal" defaultValue={props.nominal ?? ""} disabled={off} className={selectClass} required>
          {!props.nominal && <option value="">Choose an account</option>}
          {props.nominals.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="text-[12px]">{props.reason ?? "No suggestion. Choose an account."}</span>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-muted">
          Tax rate
          <select name="taxType" defaultValue={props.taxType ?? ""} disabled={off} className={selectClass}>
            <option value="">Not set</option>
            {props.taxTypes.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-muted">
          Cost centre
          <select name="costCentre" defaultValue={props.costCentre ?? ""} disabled={off} className={selectClass}>
            <option value="">None</option>
            {props.costCentres.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {props.editable && (
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "Saving" : "Save coding"}
          </Button>
          <span role="status" className={`text-[12px] ${state.error ? "text-flagged-fg" : "text-muted"}`}>
            {state.error ?? (state.ok ? "Coding saved." : "")}
          </span>
        </div>
      )}
    </form>
  );
}
