"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { restoreDropped, type IntakeState } from "./intakeActions";

/** Restores one dropped document, after a confirmation. */
export function RestoreDroppedButton({ invoiceId }: { invoiceId: string }) {
  const [state, action, pending] = useActionState<IntakeState, FormData>(restoreDropped, {});
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm("Restore this document? It will be treated as an invoice: read, checked and sent to the review queue for approval.")) e.preventDefault();
      }}
      className="flex flex-col items-end gap-1"
    >
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <Button type="submit" size="sm" disabled={pending || !!state.ok}>
        {state.ok ? "Restored" : pending ? "Restoring" : "Restore"}
      </Button>
      <span role="status" className={`text-[12px] ${state.error ? "text-flagged-fg" : "text-ready-fg"}`}>
        {state.error ?? state.ok ?? ""}
      </span>
    </form>
  );
}
