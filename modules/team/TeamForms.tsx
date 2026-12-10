"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { changeRole, inviteMember, removeMember, renameMember, type TeamState } from "./actions";

function Status({ state }: { state: TeamState }) {
  return (
    <span role="status" className={`text-[12px] ${state.error ? "text-flagged-fg" : "text-ready-fg"}`}>
      {state.error ?? state.ok ?? ""}
    </span>
  );
}

const ROLE_OPTIONS = [
  ["approver", "Approver: reviews, codes and approves invoices"],
  ["viewer", "Viewer: sees everything, changes nothing"],
  ["admin", "Admin: everything, plus Xero, settings and the team"],
] as const;

export function InviteMemberForm() {
  const [state, action, pending] = useActionState<TeamState, FormData>(inviteMember, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <Field label="Name">
        <Input name="name" required maxLength={120} className="w-52" />
      </Field>
      <Field label="Work email">
        <Input name="email" type="email" required maxLength={320} className="w-64" />
      </Field>
      <Field label="Role">
        <Select name="role" defaultValue="approver" aria-label="Role">
          {ROLE_OPTIONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </Field>
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? "Sending" : "Send invitation"}
      </Button>
      <Status state={state} />
    </form>
  );
}

export function MemberControls({ userId, name, role, isSelf }: { userId: string; name: string; role: string; isSelf: boolean }) {
  const [roleState, roleAction, rolePending] = useActionState<TeamState, FormData>(changeRole, {});
  const [nameState, nameAction, namePending] = useActionState<TeamState, FormData>(renameMember, {});
  const [removeState, removeAction, removePending] = useActionState<TeamState, FormData>(removeMember, {});
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={nameAction} className="flex items-center gap-1.5">
        <input type="hidden" name="userId" value={userId} />
        <Input name="name" defaultValue={name} required maxLength={120} aria-label={`Name of ${name}`} className="h-(--h-button-sm) w-44" />
        <Button type="submit" size="sm" disabled={namePending}>
          Rename
        </Button>
      </form>
      {!isSelf && (
        <form action={roleAction} className="flex items-center gap-1.5">
          <input type="hidden" name="userId" value={userId} />
          <Select name="role" defaultValue={role} aria-label={`Role of ${name}`} className="h-(--h-button-sm)">
            <option value="admin">Admin</option>
            <option value="approver">Approver</option>
            <option value="viewer">Viewer</option>
          </Select>
          <Button type="submit" size="sm" disabled={rolePending}>
            Change role
          </Button>
        </form>
      )}
      {!isSelf && (
        <form
          action={removeAction}
          onSubmit={(e) => {
            if (!window.confirm(`Remove ${name} from the team? They will no longer be able to sign in to this organisation.`)) e.preventDefault();
          }}
        >
          <input type="hidden" name="userId" value={userId} />
          <Button type="submit" size="sm" variant="danger" disabled={removePending}>
            Remove
          </Button>
        </form>
      )}
      <Status state={removeState.error || removeState.ok ? removeState : roleState.error || roleState.ok ? roleState : nameState} />
    </div>
  );
}
