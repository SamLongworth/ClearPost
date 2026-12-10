"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { newIntakeAddress, type IntakeState } from "./intakeActions";

/** Replaces the intake address, after a confirmation that says what stops working. */
export function NewIntakeAddressButton() {
  const [state, action, pending] = useActionState<IntakeState>(newIntakeAddress, {});
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm("Get a new intake address? The current one stops working at once: emails sent or forwarded to it will no longer arrive. You will need to update your forwarding rules.")) e.preventDefault();
      }}
      className="flex flex-wrap items-center gap-3"
    >
      <Button type="submit" size="sm" variant="danger" disabled={pending}>
        {pending ? "Changing" : "Get a new address"}
      </Button>
      <span role="status" className={`text-[12px] ${state.error ? "text-flagged-fg" : "text-ready-fg"}`}>
        {state.error ?? state.ok ?? ""}
      </span>
    </form>
  );
}
