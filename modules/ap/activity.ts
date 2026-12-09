import { EMAIL_EVENT_TEXT, EVENT_TEXT } from "./detail";

/* The Activity log's filters and its one line per event (our own summary, or a fixed label). Pure. */

export const ACTIVITY_FILTERS = [
  { value: "all", label: "Everything", prefix: null },
  { value: "invoices", label: "Invoices", prefix: "invoice." },
  { value: "email", label: "Email intake", prefix: "email." },
  { value: "xero", label: "Xero", prefix: "xero." },
  { value: "settings", label: "Settings", prefix: "settings." },
] as const;
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number]["value"];

const OTHER_TEXT: Record<string, string> = {
  "xero.connected": "Xero connected",
  "xero.disconnected": "Xero disconnected",
  "xero.needs_reauth": "Xero connection needs reconnecting",
  "xero.sync_completed": "Synced from Xero",
  "xero.bank_details_changed": "Bank details changed in Xero",
  "settings.changed": "Settings changed",
};

/** The line shown for an event: its own summary (never invoice contents), else a fixed label, else its name. */
export function activityLine(e: { event_type: string; detail: { summary?: unknown } | null }): string {
  const summary = typeof e.detail?.summary === "string" ? e.detail.summary : null;
  return summary ?? EVENT_TEXT[e.event_type] ?? EMAIL_EVENT_TEXT[e.event_type] ?? OTHER_TEXT[e.event_type] ?? e.event_type;
}
