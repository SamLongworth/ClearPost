"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { inviteBudgetHolderAction, type InviteState } from "../actions";

export function InviteBudgetHolderForm() {
  const [state, action, pending] = useActionState<InviteState, FormData>(inviteBudgetHolderAction, {});
  return (
    <form action={action} aria-label="Invite a budget holder" className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <div className="min-w-[200px] flex-1">
          <Field label="Name">
            <Input name="name" required maxLength={120} className="w-full" />
          </Field>
        </div>
        <div className="min-w-[220px] flex-1">
          <Field label="Email address">
            <Input name="email" type="email" required maxLength={320} className="w-full" />
          </Field>
        </div>
        <div className="min-w-[160px] flex-1">
          <Field label="Department" hint="For example Marketing.">
            <Input name="department" required maxLength={80} className="w-full" />
          </Field>
        </div>
      </div>
      <div>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Inviting" : "Send invitation"}
        </Button>
      </div>
      <p role="status" className={`m-0 ${state.error ? "font-medium text-flagged-fg" : "text-ready-fg"}`}>
        {state.error ?? state.ok ?? ""}
      </p>
    </form>
  );
}
