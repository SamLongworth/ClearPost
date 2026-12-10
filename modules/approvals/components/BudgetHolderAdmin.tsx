"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { ConfirmSubmitButton } from "@/components/ui/ConfirmButton";
import { changeDepartmentAction, removeBudgetHolderAction, renameDepartmentAction, type ActionState } from "../actions";

const input = "h-(--h-button) rounded-control border border-line-strong bg-surface px-2 text-ink";

function Status({ state }: { state: ActionState }) {
  if (!state.error && !state.ok) return null;
  return (
    <p role="status" className={`m-0 text-[12px] ${state.error ? "font-medium text-flagged-fg" : "text-ready-fg"}`}>
      {state.error ?? state.ok}
    </p>
  );
}

/** One budget holder: change their department (a label), or remove them (access ends at once). */
export function BudgetHolderRow({ userId, name, department }: { userId: string; name: string; department: string }) {
  const [moveState, move, moving] = useActionState<ActionState, FormData>(changeDepartmentAction, {});
  const [removeState, remove, removing] = useActionState<ActionState, FormData>(removeBudgetHolderAction, {});
  return (
    <li aria-label={name} className="flex flex-col gap-2 border-t border-divider px-4 py-3 first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{name}</span>
        <span className="text-muted">{department || "No department"}</span>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <form action={move} aria-label={`Change ${name}'s department`} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="userId" value={userId} />
          <label className="flex flex-col gap-1 text-[12px] text-muted">
            Department
            <input name="department" defaultValue={department} required maxLength={80} className={input} />
          </label>
          <Button type="submit" size="sm" disabled={moving}>
            Change department
          </Button>
        </form>
        <form action={remove} aria-label={`Remove ${name}`} className="ml-auto">
          <input type="hidden" name="userId" value={userId} />
          <ConfirmSubmitButton
            size="sm"
            variant="danger"
            disabled={removing}
            message={`Remove ${name}? They lose access at once. Their pending requests are cancelled and those invoices go back to the review queue.`}
          >
            Remove
          </ConfirmSubmitButton>
        </form>
      </div>
      <Status state={moveState} />
      <Status state={removeState} />
    </li>
  );
}

/** One department: rename it. A label only; who can see what does not change. */
export function DepartmentRow({ id, name, members }: { id: string; name: string; members: number }) {
  const [state, rename, renaming] = useActionState<ActionState, FormData>(renameDepartmentAction, {});
  return (
    <li aria-label={name} className="flex flex-col gap-2 border-t border-divider px-4 py-3 first:border-t-0">
      <form action={rename} aria-label={`Rename ${name}`} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="departmentId" value={id} />
        <label className="flex flex-col gap-1 text-[12px] text-muted">
          Name
          <input name="name" defaultValue={name} required maxLength={80} className={input} />
        </label>
        <Button type="submit" size="sm" disabled={renaming}>
          Rename
        </Button>
        <span className="ml-auto text-[12px] text-muted">{members === 1 ? "1 budget holder" : `${members} budget holders`}</span>
      </form>
      <Status state={state} />
    </li>
  );
}
