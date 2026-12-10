import type { ChipTone } from "@/components/ui/Chip";

export type InvoiceStatus =
  | "received"
  | "extracting"
  | "needs_review"
  | "ready"
  | "flagged"
  | "approved"
  | "posting"
  | "posted"
  | "rejected"
  | "failed";

/** Database status to the label and chip shown in the UI. */
export const STATUS_DISPLAY: Record<InvoiceStatus, { label: string; tone: ChipTone }> = {
  received: { label: "Processing", tone: "neutral" },
  extracting: { label: "Processing", tone: "neutral" },
  needs_review: { label: "Needs review", tone: "review" },
  ready: { label: "Ready to post", tone: "ready" },
  flagged: { label: "Flagged", tone: "flagged" },
  approved: { label: "Approved", tone: "neutral" },
  posting: { label: "Posting", tone: "neutral" },
  posted: { label: "Posted", tone: "neutral" },
  rejected: { label: "Rejected", tone: "neutral" },
  failed: { label: "Failed", tone: "flagged" },
};

export const AWAITING_APPROVAL: InvoiceStatus[] = ["needs_review", "ready", "flagged"];
export const OPEN_STATUSES: InvoiceStatus[] = ["received", "extracting", "needs_review", "ready", "flagged", "approved", "posting", "failed"];
