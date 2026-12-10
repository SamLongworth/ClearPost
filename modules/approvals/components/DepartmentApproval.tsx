"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { cancelRequestAction, sendForApprovalAction, type ActionState } from "../actions";
import type { DepartmentLabel } from "../labels";

export type HolderOption = { value: string; label: string; disabledReason: string | null };
export type RequestView = {
  id: string;
  state: string;
  label: DepartmentLabel | null;
  summary: string;
  note: string | null;
  outcome: string | null;
  canCancel: boolean;
};

const textareaClass = "min-h-16 rounded-control border border-line-strong bg-surface px-2 py-1.5 text-ink";

function Status({ state }: { state: ActionState }) {
  return (
    <p role="status" className={`m-0 text-[12px] ${state.error ? "font-medium text-flagged-fg" : "text-ready-fg"}`}>
      {state.error ?? state.ok ?? ""}
    </p>
  );
}

/** Department approval on the AP invoice screen: the latest request, send for approval, cancel. */
export function DepartmentApproval(props: { invoiceId: string; request: RequestView | null; holders: HolderOption[]; canSend: boolean; sendBlocker: string | null }) {
  const [sendState, send, sending] = useActionState<ActionState, FormData>(sendForApprovalAction, {});
  const [cancelState, cancel, cancelling] = useActionState<ActionState, FormData>(cancelRequestAction, {});
  const r = props.request;
  const anyEligible = props.holders.some((h) => !h.disabledReason);

  return (
    <section aria-label="Department approval" className="flex flex-col gap-2 rounded-panel border border-line bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-[13px] font-semibold">Department approval</h2>
        {r?.label && <Chip tone={r.label.tone}>{r.label.text}</Chip>}
      </div>

      {r && (
        <div className="flex flex-col gap-1">
          <p className="m-0">{r.summary}</p>
          {r.note && <p className="m-0 whitespace-pre-wrap break-words text-ink-secondary">Note for the budget holder: {r.note}</p>}
          {r.outcome && <p className="m-0 whitespace-pre-wrap break-words text-ink-secondary">{r.outcome}</p>}
        </div>
      )}

      {r?.state === "pending" && r.canCancel && (
        <form action={cancel} aria-label="Cancel the approval request" className="flex flex-col gap-2">
          <input type="hidden" name="requestId" value={r.id} />
          <input type="hidden" name="invoiceId" value={props.invoiceId} />
          <label className="flex flex-col gap-1 text-[12px] text-muted">
            Why cancel? (required; the budget holder sees it)
            <textarea name="comment" required maxLength={1000} className={textareaClass} />
          </label>
          <div>
            <Button type="submit" size="sm" disabled={cancelling}>
              Cancel request
            </Button>
          </div>
          <Status state={cancelState} />
        </form>
      )}

      {props.canSend && (
        <form action={send} aria-label="Send for approval" className="flex flex-col gap-2 border-t border-divider pt-2 first:border-t-0 first:pt-0">
          <input type="hidden" name="invoiceId" value={props.invoiceId} />
          <label className="flex flex-col gap-1 text-[12px] text-muted">
            Budget holder
            <select name="holder" aria-label="Budget holder" required defaultValue="" className="h-(--h-button) rounded-control border border-line-strong bg-surface px-2 text-ink">
              <option value="" disabled>
                {props.holders.length ? "Choose a budget holder" : "No budget holders yet (Settings, Budget holders)"}
              </option>
              {props.holders.map((h) => (
                <option key={h.value} value={h.value} disabled={h.disabledReason !== null}>
                  {h.label}
                  {h.disabledReason ? ` (${h.disabledReason})` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-muted">
            Note for the budget holder (optional; shown in the portal, never in the email)
            <textarea name="note" maxLength={1000} className={textareaClass} />
          </label>
          <div>
            <Button type="submit" disabled={sending || !anyEligible}>
              Send for approval
            </Button>
          </div>
          <Status state={sendState} />
        </form>
      )}
      {!props.canSend && !r && props.sendBlocker && <p className="m-0 text-[12px] text-muted">{props.sendBlocker}</p>}
    </section>
  );
}
