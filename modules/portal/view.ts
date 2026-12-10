// What the portal shows, from what the database's portal functions return (pure, unit tested). The portal
// never reads a table: these shapes are all a budget holder ever receives.
import { formatAmount } from "@/lib/format";
import type { ChipTone } from "@/components/ui/Chip";

export type PortalRequestRow = {
  request_id: string;
  state: string;
  invoice_number: string | null;
  supplier: string | null;
  invoice_date: string | null;
  currency: string | null;
  gross: number | string | null;
  department: string;
  requested_by: string | null;
  requested_at: string;
  decided_at: string | null;
};

export type PortalInvoice = {
  request: {
    id: string;
    state: string;
    department: string;
    requestedBy: string | null;
    requestedAt: string;
    note: string | null;
    decidedAt: string | null;
    decisionComment: string | null;
    blocker: string | null;
  };
  invoice: {
    supplier: string | null;
    invoiceNumber: string | null;
    invoiceDate: string | null;
    dueDate: string | null;
    currency: string | null;
    net: number | string | null;
    vat: number | string | null;
    gross: number | string | null;
    docType: string | null;
    status: string;
    hasDocument: boolean;
    checks: { check: string; result: string }[];
  };
  lines: { lineNo: number; description: string | null; quantity: number | string | null; unitAmount: number | string | null; net: number | string | null; vat: number | string | null }[];
};

/** £1,234.56 for pounds; otherwise the currency code, e.g. EUR 1,234.56. */
export function money(value: number | string | null, currency: string | null): string {
  if (value === null || value === "") return "Not shown";
  const body = formatAmount(value);
  const cur = (currency ?? "GBP").trim().toUpperCase();
  return cur === "GBP" ? `£${body}` : `${cur} ${body}`;
}

export const CHECK_NAMES: Record<string, string> = {
  duplicate: "Not a duplicate",
  supplier: "Supplier recognised",
  totals: "Totals add up",
  bank: "Bank details match",
  sanity: "Date, VAT rate and currency",
};

export const CHECK_RESULTS: Record<string, { label: string; tone: ChipTone }> = {
  pass: { label: "Passed", tone: "ready" },
  fail: { label: "Failed", tone: "flagged" },
  warn: { label: "Needs a look", tone: "review" },
  na: { label: "Not applicable", tone: "neutral" },
};

/** The request's state as the budget holder sees it. */
export function requestState(state: string, blocker: string | null = null): { label: string; tone: ChipTone; canDecide: boolean } {
  switch (state) {
    case "pending":
      return blocker ? { label: "Waiting", tone: "review", canDecide: false } : { label: "Waiting for you", tone: "review", canDecide: true };
    case "approved":
      return { label: "You approved it", tone: "ready", canDecide: false };
    case "rejected":
      return { label: "You rejected it", tone: "flagged", canDecide: false };
    case "cancelled":
      return { label: "Cancelled", tone: "neutral", canDecide: false };
    default:
      return { label: "Not available", tone: "neutral", canDecide: false };
  }
}
