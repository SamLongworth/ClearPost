import { AWAITING_APPROVAL, type InvoiceStatus } from "./status";
import type { DepartmentLabel } from "@/modules/approvals/labels";
import type { CheckResult } from "@/components/ui/CheckIndicator";

export type QueueRow = {
  id: string;
  supplier: string;
  ref: string;
  receivedAt: string;
  dueDate: string | null;
  net: number;
  vat: number;
  gross: number;
  nominal: string | null;
  checks: CheckResult[];
  checkLabel: string | null;
  confidence: number | null;
  approver: string | null;
  /** The department-approval label from the latest request (departments are labels only). */
  department?: DepartmentLabel | null;
  status: InvoiceStatus;
  postedAt: string | null;
};

export type Kpis = {
  awaiting: { gross: number; count: number; flagged: number };
  dueSoon: { gross: number; count: number };
  posted: { gross: number; count: number };
  postedWithoutEdits: number | null;
};

/** Reads the checks jsonb written by the checks engine: { results: [{check, result}], label }. Checks that do not apply (na) are left out. */
export function parseChecks(raw: unknown): { results: CheckResult[]; label: string | null } {
  const obj = (raw ?? {}) as { results?: unknown; label?: unknown };
  const results = Array.isArray(obj.results)
    ? obj.results
        .map((r) => (r as { result?: unknown }).result)
        .filter((r): r is CheckResult => r === "pass" || r === "warn" || r === "fail")
    : [];
  return { results, label: typeof obj.label === "string" ? obj.label : null };
}

const sum = (rows: QueueRow[], k: "net" | "vat" | "gross") => Math.round(rows.reduce((t, r) => t + r[k] * 100, 0)) / 100;
export const totals = (rows: QueueRow[]) => ({ net: sum(rows, "net"), vat: sum(rows, "vat"), gross: sum(rows, "gross") });

/**
 * KPIs, leading with money. `postedInPeriod` are posted invoices in the selected period;
 * `editedIds` are those with a field edited before approval.
 */
export function computeKpis(open: QueueRow[], postedInPeriod: QueueRow[], editedIds: Set<string>, todayIso: string): Kpis {
  const awaiting = open.filter((r) => AWAITING_APPROVAL.includes(r.status));
  const in7 = new Date(`${todayIso}T00:00:00Z`);
  in7.setUTCDate(in7.getUTCDate() + 7);
  const limit = in7.toISOString().slice(0, 10);
  const dueSoon = awaiting.filter((r) => r.dueDate !== null && r.dueDate >= todayIso && r.dueDate <= limit);
  const unedited = postedInPeriod.filter((r) => !editedIds.has(r.id)).length;
  return {
    awaiting: { gross: totals(awaiting).gross, count: awaiting.length, flagged: awaiting.filter((r) => r.status === "flagged").length },
    dueSoon: { gross: totals(dueSoon).gross, count: dueSoon.length },
    posted: { gross: totals(postedInPeriod).gross, count: postedInPeriod.length },
    postedWithoutEdits: postedInPeriod.length ? Math.round((unedited / postedInPeriod.length) * 1000) / 10 : null,
  };
}
