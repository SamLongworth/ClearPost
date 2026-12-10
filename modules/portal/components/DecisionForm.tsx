"use client";

import { useActionState } from "react";
import { decideRequest, type DecisionState } from "@/app/portal/actions";
import { Button } from "@/components/ui/Button";

/**
 * Approve (comment optional) or Reject (comment required). Two buttons on one form; the database checks
 * everything again when either is pressed.
 */
export function DecisionForm({ requestId }: { requestId: string }) {
  const [state, action, pending] = useActionState<DecisionState, FormData>(decideRequest, {});
  if (state.ok) {
    return (
      <p role="status" className="m-0 rounded-panel border border-line bg-ready-bg px-3.5 py-3 font-medium text-ready-fg">
        {state.ok}
      </p>
    );
  }
  return (
    <form action={action} aria-label="Your decision" className="flex flex-col gap-3">
      <input type="hidden" name="requestId" value={requestId} />
      <label className="flex flex-col gap-1 text-muted">
        Comment (optional to approve, required to reject)
        <textarea name="comment" maxLength={1000} rows={3} className="min-h-20 rounded-control border border-line-strong bg-surface px-2 py-1.5 text-ink" />
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" name="decision" value="approve" variant="primary" disabled={pending} className="h-11 sm:flex-1">
          Approve
        </Button>
        <Button type="submit" name="decision" value="reject" variant="danger" disabled={pending} className="h-11 sm:flex-1">
          Reject
        </Button>
      </div>
      {state.error ? (
        <p role="alert" className="m-0 font-medium text-flagged-fg">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
