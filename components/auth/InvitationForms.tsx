"use client";

import { useActionState } from "react";
import { acceptInvitation, setFirstPassword, type FormState } from "@/app/(auth)/invitationActions";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";

function Error({ state }: { state: FormState }) {
  return state.error ? (
    <p role="alert" className="m-0 text-flagged-fg">
      {state.error}
    </p>
  ) : null;
}

/** The token is used only when Accept is pressed, never on opening the link. */
export function AcceptInvitationForm({ tokenHash, type }: { tokenHash: string; type: "invite" | "magiclink" }) {
  const [state, action, pending] = useActionState<FormState, FormData>(acceptInvitation, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="token_hash" value={tokenHash} />
      <input type="hidden" name="type" value={type} />
      <Error state={state} />
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? "Accepting" : "Accept invitation"}
      </Button>
    </form>
  );
}

export function FirstPasswordForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(setFirstPassword, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <Field label="New password" hint="At least 12 characters.">
        <Input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} autoFocus />
      </Field>
      <Field label="Confirm password">
        <Input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
      </Field>
      <Error state={state} />
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? "Saving" : "Set password and continue"}
      </Button>
    </form>
  );
}
