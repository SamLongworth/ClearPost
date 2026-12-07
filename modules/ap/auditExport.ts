/*
  Exporting an invoice's audit trail (CSV download and print view). Pure functions only: the routes load the
  data through the signed-in user's own session (row-level security decides what is visible) and pass it in.

  What goes into an export, and what never does:
    - each event's own summary line (exactly what the screen's audit trail shows), its type in plain words,
      who did it and when;
    - the comment or note typed with a decision, from the tables that hold it (approvals, bank
      verifications, department requests, the hold note, the send-back comment), all readable on the
      screens by the same person;
    - the status before and after, for events that change it;
    - NEVER an event's raw detail: bank details appear only as the masked display the screen shows
      ("sort code 99-01-03, account ending 0039"), already inside the summary line, and nothing else from the
      payload (identifiers, codes, flags) is exported.
*/
import { EVENT_TEXT } from "./detail";
import { STATUS_DISPLAY, type InvoiceStatus } from "./status";

export type ExportEvent = { created_at: string; event_type: string; actor_type: string; actor_id: string | null; detail: Record<string, unknown> | null };
export type Person = { name: string; role: string };
/** A comment or note, with the event it belongs to (event type, who, when). */
export type CommentSource = { eventTypes: string[]; actorId: string | null; at: string; text: string };

export type ExportRow = {
  utc: string; // ISO 8601
  london: string; // 28 Nov 2026 16:02:31
  event: string; // plain words
  details: string; // the screen's own line
  who: string; // "Name (role)" or "System"
  statusBefore: string;
  statusAfter: string;
  comment: string;
};

const PAIR_WINDOW_MS = 10_000;

/** The status an event leaves the invoice in, for the events that change it (from the database's own rules). */
export function statusAfterEvent(e: ExportEvent): InvoiceStatus | null {
  switch (e.event_type) {
    case "invoice.received":
    case "invoice.uploaded":
      return "received";
    case "invoice.checked": {
      const s = e.detail?.status;
      return s === "ready" || s === "needs_review" || s === "flagged" ? s : null;
    }
    case "invoice.approved":
    case "invoice.posting_retried":
      return "approved";
    case "invoice.rejected":
      return "rejected";
    case "invoice.sent_back":
      return "needs_review";
    case "invoice.posted_to_xero":
      return "posted";
    case "invoice.posting_failed":
      return "failed";
    default:
      return null;
  }
}

const statusLabel = (s: InvoiceStatus | null) => (s ? STATUS_DISPLAY[s].label : "");

/**
 * One row per event, oldest first. `people` maps user ids to name and role; `comments` are paired with their
 * events by type, person and time (written in the same transaction, so seconds apart at most).
 */
export function buildExportRows(
  events: ExportEvent[],
  people: Map<string, Person>,
  comments: CommentSource[],
  formatLondon: (iso: string) => string,
): ExportRow[] {
  const sorted = [...events].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
  const unused = comments.map((c) => ({ ...c, t: Date.parse(c.at) }));
  let current: InvoiceStatus | null = null;
  return sorted.map((e) => {
    const after = statusAfterEvent(e);
    const before = current;
    if (after) current = after;
    const changes = after !== null && after !== before;

    // The nearest unused comment for this event type (and person, when both are known).
    const t = Date.parse(e.created_at);
    let best = -1;
    for (let i = 0; i < unused.length; i++) {
      const c = unused[i];
      if (!c.eventTypes.includes(e.event_type)) continue;
      if (c.actorId && e.actor_id && c.actorId !== e.actor_id) continue;
      if (Math.abs(c.t - t) > PAIR_WINDOW_MS) continue;
      if (best === -1 || Math.abs(c.t - t) < Math.abs(unused[best].t - t)) best = i;
    }
    let comment = "";
    if (best !== -1) {
      comment = unused[best].text;
      unused.splice(best, 1);
    } else if (e.detail?.comment === true || e.detail?.note === true) {
      // The event says a comment was given, but only the latest hold note and send-back comment are kept.
      comment = "(a comment was given; its text is no longer kept)";
    }

    const person = e.actor_id ? people.get(e.actor_id) : undefined;
    const summary = typeof e.detail?.summary === "string" ? e.detail.summary : "";
    return {
      utc: new Date(e.created_at).toISOString(),
      london: formatLondon(e.created_at),
      event: EVENT_TEXT[e.event_type] ?? e.event_type,
      details: summary,
      who: e.actor_type === "user" ? (person ? `${person.name} (${person.role})` : "A former member") : "System",
      statusBefore: changes ? statusLabel(before) : "",
      statusAfter: changes ? statusLabel(after) : "",
      comment,
    };
  });
}

// ------------------------------------------------------------------------------------------------- CSV

/**
 * One CSV cell. A cell that starts with = + - @ (or a tab or carriage return) could run as a formula in Excel
 * or Sheets, so it is prefixed with an apostrophe, which shows the text as typed. Every cell is quoted, and
 * quotes inside are doubled; line breaks stay inside the quotes.
 */
export function csvCell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** The whole file: UTF-8 with a byte-order mark (so Excel reads £ and accents), CRLF line ends. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return `﻿${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

export type ExportHeader = { supplier: string; invoiceNumber: string; amount: string; status: string; exportedBy: string; exportedAtUtc: string; exportedAtLondon: string; sample: boolean };

export const COLUMNS = ["Time (UTC, ISO 8601)", "Time (London)", "Event", "Details", "Who", "Status before", "Status after", "Comment or note"];

export function auditCsv(header: ExportHeader, rows: ExportRow[]): string {
  return toCsv([
    ["Audit trail", header.sample ? "Sample data" : ""],
    ["Supplier", header.supplier],
    ["Invoice number", header.invoiceNumber],
    ["Amount", header.amount],
    ["Current status", header.status],
    ["Exported by", header.exportedBy],
    ["Exported at", `${header.exportedAtUtc} (${header.exportedAtLondon} London)`],
    [],
    COLUMNS,
    ...rows.map((r) => [r.utc, r.london, r.event, r.details, r.who, r.statusBefore, r.statusAfter, r.comment]),
  ]);
}

/** clearpost-audit-<invoice number>-<date>.csv, with only safe characters in the number. */
export function exportFileName(invoiceNumber: string | null, londonDate: string): string {
  const safe = (invoiceNumber ?? "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "no-number";
  return `clearpost-audit-${safe}-${londonDate}.csv`;
}
