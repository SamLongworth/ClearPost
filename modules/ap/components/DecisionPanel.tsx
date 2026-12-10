"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/Button";
import { decide, type DecisionState } from "../decisionActions";

type Mode = null | "reject" | "send_back" | "hold" | "assign" | "verify_bank";

const textareaClass = "min-h-16 rounded-control border border-line-strong bg-surface px-2 py-1.5 text-ink";

/**
 * The actions on the detail screen. The primary action is disabled with the database's own reason
 * (why_cannot_approve) whenever this person cannot approve; the database checks everything again.
 */
export function DecisionPanel(props: {
  invoiceId: string;
  canDecide: boolean; // admin or approver
  approveBlocker: string | null;
  overrideNeeded: boolean; // an admin approving an invoice assigned to someone else
  canSendBack: boolean;
  onHold: { note: string | null } | null;
  open: boolean; // still awaiting a decision
  assignee: string | null;
  approvers: { id: string; name: string }[];
  /** Null when the bank check raised nothing to verify; otherwise whether this person may, and why not. */
  bankVerify: { allowed: boolean; reason: string | null } | null;
  /** Shown when the bank details match details that changed in Xero recently; admins may acknowledge. */
  xeroChange: { allowed: boolean; reason: string | null } | null;
  failed: boolean; // the posting failed: retry, or send back to correct it
}) {
  const [state, action, pending] = useActionState<DecisionState, FormData>(decide, {});
  const [mode, setMode] = useState<Mode>(null);
  const blocked = props.approveBlocker !== null || !props.canDecide;

  // The form for the chosen secondary action opens above the bar, at a readable width.
  const opened = mode ? (
    <div className="max-w-[720px]">
        {mode === "verify_bank" && (
          <form action={action} className="flex flex-col gap-2 rounded-panel border border-line bg-surface p-3" onSubmit={() => setMode(null)} aria-label="Verify bank details">
            <input type="hidden" name="invoiceId" value={props.invoiceId} />
            <input type="hidden" name="action" value="verify_bank" />
            <p className="m-0 text-[12px] leading-normal text-muted">
              Confirm the bank details with the supplier using contact details you already hold, never ones printed on this invoice. You will not be able to approve this invoice
              afterwards.
            </p>
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              How did you confirm them? (required)
              <select name="method" required defaultValue="" className="h-(--h-button) rounded-control border border-line-strong bg-surface px-2 text-ink">
                <option value="" disabled>
                  Choose
                </option>
                <option value="phone_known_number">Phone call to a number we already hold</option>
                <option value="in_person">In person</option>
                <option value="other">Other (explain in the note)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              Note: who you spoke to and when (required)
              <textarea name="text" className={textareaClass} required maxLength={1000} />
            </label>
            <label className="flex items-start gap-2 text-[12px] text-ink-secondary">
              <input type="checkbox" name="keepExisting" className="mt-0.5" />
              The supplier still uses its earlier account too (keep it on file). Leave unticked if the supplier has changed bank.
            </label>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={pending}>
                Record verification
              </Button>
              <Button size="sm" onClick={() => setMode(null)}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {mode && mode !== "assign" && mode !== "verify_bank" && (
          <form action={action} className="flex flex-col gap-2 rounded-panel border border-line bg-surface p-3" onSubmit={() => setMode(null)}>
            <input type="hidden" name="invoiceId" value={props.invoiceId} />
            <input type="hidden" name="action" value={mode} />
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              {mode === "reject" ? "Why is it rejected? (required)" : mode === "hold" ? "Note: what are you waiting for? (required)" : "What needs reviewing? (required)"}
              <textarea name="text" className={textareaClass} required maxLength={1000} />
            </label>
            <div className="flex gap-2">
              <Button type="submit" size="sm" variant={mode === "reject" ? "danger" : "secondary"} disabled={pending}>
                {mode === "reject" ? "Reject invoice" : mode === "hold" ? "Put on hold" : "Send back"}
              </Button>
              <Button size="sm" onClick={() => setMode(null)}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {mode === "assign" && (
          <form action={action} className="flex flex-col gap-2 rounded-panel border border-line bg-surface p-3" onSubmit={() => setMode(null)}>
            <input type="hidden" name="invoiceId" value={props.invoiceId} />
            <input type="hidden" name="action" value="assign" />
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              Approver
              <select name="assignee" defaultValue={props.assignee ?? ""} className="h-(--h-button) rounded-control border border-line-strong bg-surface px-2 text-ink">
                <option value="">Nobody (any approver)</option>
                {props.approvers.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={pending}>
                Save assignment
              </Button>
              <Button size="sm" onClick={() => setMode(null)}>
                Cancel
              </Button>
            </div>
          </form>
        )}

    </div>
  ) : null;

  return (
    <div role="group" aria-label="Actions" className="flex flex-col gap-3">
      {opened}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
      <form action={action} className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <input type="hidden" name="invoiceId" value={props.invoiceId} />
        <input type="hidden" name="action" value="approve" />
        {props.open && props.canDecide && !blocked && (
          <label className="flex flex-col gap-1 text-[12px] text-muted sm:w-[260px]">
            {props.overrideNeeded ? "Comment (required: this invoice is assigned to someone else, so this is an admin override)" : "Comment (optional)"}
            <textarea name="text" rows={1} className={`${textareaClass} min-h-(--h-button) resize-y`} required={props.overrideNeeded} maxLength={1000} />
          </label>
        )}
        <Button type="submit" variant="primary" disabled={blocked || pending || !props.open} className="h-11 px-5 text-[14px] font-semibold sm:self-end">
          {pending ? "Saving" : "Approve and post draft bill to Xero"}
        </Button>
        <p className="m-0 min-w-0 text-[12px] leading-normal text-muted sm:max-w-[420px] sm:self-center">
          {!props.canDecide ? "Only admins and approvers can approve invoices." : (props.approveBlocker ?? "Approving creates a draft bill in Xero with the document attached.")}
        </p>
      </form>

      <div className="flex flex-wrap gap-2 lg:justify-end">
      {props.open && props.canDecide && (
        <>
          {props.onHold ? (
            <form action={action}>
              <input type="hidden" name="invoiceId" value={props.invoiceId} />
              <input type="hidden" name="action" value="release" />
              <Button type="submit" disabled={pending}>
                Release hold
              </Button>
            </form>
          ) : (
            <Button onClick={() => setMode(mode === "hold" ? null : "hold")} aria-expanded={mode === "hold"}>
              Hold and contact supplier
            </Button>
          )}
          {props.bankVerify && (
            <Button
              disabled={!props.bankVerify.allowed}
              title={props.bankVerify.reason ?? undefined}
              onClick={() => setMode(mode === "verify_bank" ? null : "verify_bank")}
              aria-expanded={mode === "verify_bank"}
            >
              Verify bank details
            </Button>
          )}
          {props.canSendBack && (
            <Button onClick={() => setMode(mode === "send_back" ? null : "send_back")} aria-expanded={mode === "send_back"}>
              Send back to review
            </Button>
          )}
          <Button onClick={() => setMode(mode === "assign" ? null : "assign")} aria-expanded={mode === "assign"}>
            Assign
          </Button>
          <Button variant="danger" onClick={() => setMode(mode === "reject" ? null : "reject")} aria-expanded={mode === "reject"}>
            Reject
          </Button>
        </>
      )}

      {props.failed && props.canDecide && (
        <>
          <form action={action}>
            <input type="hidden" name="invoiceId" value={props.invoiceId} />
            <input type="hidden" name="action" value="retry" />
            <Button type="submit" disabled={pending}>
              Retry posting
            </Button>
          </form>
          <Button onClick={() => setMode(mode === "send_back" ? null : "send_back")} aria-expanded={mode === "send_back"}>
            Send back to review
          </Button>
        </>
      )}

      {props.xeroChange && props.open && props.canDecide && (
        <form action={action}>
          <input type="hidden" name="invoiceId" value={props.invoiceId} />
          <input type="hidden" name="action" value="ack_xero_bank" />
          <Button type="submit" disabled={pending || !props.xeroChange.allowed} title={props.xeroChange.reason ?? undefined}>
            Acknowledge bank change in Xero
          </Button>
        </form>
      )}
      </div>
      </div>

      {props.xeroChange && props.open && props.canDecide && (
        <p className="m-0 text-[12px] text-muted">
          {props.xeroChange.reason ?? "Acknowledge the bank change only after confirming it with the supplier, using a number you already hold."}
        </p>
      )}
      {props.bankVerify && !props.bankVerify.allowed && props.bankVerify.reason && props.open && props.canDecide && (
        <p className="m-0 text-[12px] text-muted">{props.bankVerify.reason}</p>
      )}

      <p role="status" className={`m-0 text-[12px] ${state.error ? "font-medium text-flagged-fg" : "text-ready-fg"}`}>
        {state.error ?? state.ok ?? ""}
      </p>
    </div>
  );
}
