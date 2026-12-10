// The department-approval label shown on the review queue and the invoice screen, and used to filter the
// queue (pure, unit tested). Departments are labels only: they never decide who can see what.
import type { ChipTone } from "@/components/ui/Chip";

export type DepartmentFilter = "awaiting" | "approved" | "rejected";
export type DepartmentLabel = { text: string; tone: ChipTone; filter: DepartmentFilter };

/** From the invoice's latest approval request. A cancelled request (or none) shows nothing. */
export function departmentLabel(state: string | null | undefined, department: string | null | undefined): DepartmentLabel | null {
  const name = (department ?? "").trim() || "the budget holder";
  switch (state) {
    case "pending":
      return { text: `Awaiting ${name}`, tone: "review", filter: "awaiting" };
    case "approved":
      return { text: `Approved by ${name}`, tone: "ready", filter: "approved" };
    case "rejected":
      return { text: `Rejected by ${name}`, tone: "flagged", filter: "rejected" };
    default:
      return null;
  }
}

export const DEPARTMENT_FILTERS: { value: "all" | DepartmentFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "awaiting", label: "Awaiting a department" },
  { value: "approved", label: "Approved by a department" },
  { value: "rejected", label: "Rejected by a department" },
];
