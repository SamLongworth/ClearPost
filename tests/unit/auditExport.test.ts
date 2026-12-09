import { describe, expect, it } from "vitest";
import { auditCsv, buildExportRows, COLUMNS, COMMENT_NOT_KEPT, csvCell, exportFileName, pairComments, statusAfterEvent, toCsv, type ExportEvent, type Person } from "@/modules/ap/auditExport";
import { arrivalText } from "@/modules/ap/detail";

const london = (iso: string) => `L:${iso.slice(11, 19)}`;
const ev = (t: string, type: string, over: Partial<ExportEvent> = {}): ExportEvent => ({ created_at: `2026-12-01T${t}.000Z`, event_type: type, actor_type: "system", actor_id: null, detail: null, ...over });
const SAM = "11111111-1111-4111-8111-111111111111";
const people = new Map<string, Person>([[SAM, { name: "Sam Longworth", role: "admin" }]]);

describe("csvCell", () => {
  it("quotes every cell and doubles quotes inside", () => {
    expect(csvCell("plain")).toBe('"plain"');
    expect(csvCell('say "hello"')).toBe('"say ""hello"""');
    expect(csvCell("a, b")).toBe('"a, b"');
  });

  it("keeps line breaks inside the quotes", () => {
    expect(csvCell("line one\nline two")).toBe('"line one\nline two"');
    expect(csvCell("a\r\nb")).toBe('"a\r\nb"');
  });

  it("neutralises cells that a spreadsheet could run as a formula", () => {
    expect(csvCell("=HYPERLINK(\"http://evil\")")).toBe('"\'=HYPERLINK(""http://evil"")"');
    expect(csvCell("+44 1234")).toBe("\"'+44 1234\"");
    expect(csvCell("-2+3")).toBe("\"'-2+3\"");
    expect(csvCell("@SUM(A1)")).toBe("\"'@SUM(A1)\"");
    expect(csvCell("\tcmd")).toBe("\"'\tcmd\"");
    expect(csvCell("\r=1")).toBe("\"'\r=1\"");
    // Only the first character matters: these are safe as they are.
    expect(csvCell("Total = 5")).toBe('"Total = 5"');
    expect(csvCell("2026-12-01T09:00:00.000Z")).toBe('"2026-12-01T09:00:00.000Z"');
  });

  it("writes empty and missing values as empty cells", () => {
    expect(csvCell("")).toBe('""');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
  });
});

describe("toCsv", () => {
  it("starts with a UTF-8 byte-order mark and ends each line with CRLF", () => {
    const csv = toCsv([["a", "£1"], ["b"]]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1)).toBe('"a","£1"\r\n"b"\r\n');
  });
});

describe("buildExportRows", () => {
  it("one row per event, oldest first, with who did it: name and role, or System", () => {
    const rows = buildExportRows(
      [ev("09:05:00", "invoice.approved", { actor_type: "user", actor_id: SAM, detail: { summary: "Approved" } }), ev("09:00:00", "invoice.received", { detail: { summary: "Received by email" } })],
      people,
      [],
      london,
    );
    expect(rows.map((r) => r.event)).toEqual(["Received", "Approved"]);
    expect(rows[0]).toMatchObject({ who: "System", utc: "2026-12-01T09:00:00.000Z", london: "L:09:00:00", details: "Received by email" });
    expect(rows[1].who).toBe("Sam Longworth (admin)");
    expect(buildExportRows([ev("09:00:00", "invoice.held", { actor_type: "user", actor_id: "gone" })], people, [], london)[0].who).toBe("A former member");
  });

  it("status before and after, only for events that change it", () => {
    const rows = buildExportRows(
      [
        ev("09:00:00", "invoice.received"),
        ev("09:00:01", "invoice.extracted"),
        ev("09:00:02", "invoice.checked", { detail: { status: "flagged" } }),
        ev("09:01:00", "invoice.held", { actor_type: "user", actor_id: SAM }),
        ev("09:02:00", "invoice.sent_back", { actor_type: "user", actor_id: SAM }),
        ev("09:03:00", "invoice.checked", { detail: { status: "ready" } }),
        ev("09:04:00", "invoice.approved", { actor_type: "user", actor_id: SAM }),
        ev("09:05:00", "invoice.posted_to_xero"),
      ],
      people,
      [],
      london,
    );
    expect(rows.map((r) => [r.statusBefore, r.statusAfter])).toEqual([
      ["", "Processing"],
      ["", ""],
      ["Processing", "Flagged"],
      ["", ""],
      ["Flagged", "Needs review"],
      ["Needs review", "Ready to post"],
      ["Ready to post", "Approved"],
      ["Approved", "Posted"],
    ]);
    expect(statusAfterEvent(ev("09:00:00", "invoice.checked", { detail: { status: "nonsense" } }))).toBeNull();
  });

  it("pairs each comment with its own event, and says when a comment's text is no longer kept", () => {
    const rows = buildExportRows(
      [
        ev("09:00:00", "invoice.held", { actor_type: "user", actor_id: SAM, detail: { summary: "Held", note: true } }),
        ev("09:30:00", "invoice.held", { actor_type: "user", actor_id: SAM, detail: { summary: "Held", note: true } }),
        ev("10:00:00", "invoice.approved", { actor_type: "user", actor_id: SAM, detail: { summary: "Approved" } }),
        ev("10:05:00", "invoice.rejected", { actor_type: "user", actor_id: SAM, detail: { summary: "Rejected", comment: true } }),
      ],
      people,
      [
        { eventTypes: ["invoice.held"], actorId: null, at: "2026-12-01T09:30:00.400Z", text: "Waiting for a credit note" },
        { eventTypes: ["invoice.approved"], actorId: SAM, at: "2026-12-01T10:00:00.200Z", text: "Checked against PO 1182" },
        // A comment from a different person never attaches to Sam's event.
        { eventTypes: ["invoice.rejected"], actorId: "someone-else", at: "2026-12-01T10:05:00.000Z", text: "not this one" },
      ],
      london,
    );
    expect(rows.map((r) => r.comment)).toEqual([
      "(a comment was given; its text is no longer kept)",
      "Waiting for a credit note",
      "Checked against PO 1182",
      "(a comment was given; its text is no longer kept)",
    ]);
  });

  it("an event with no comment has an empty comment cell", () => {
    const [row] = buildExportRows([ev("09:00:00", "invoice.posted_to_xero", { detail: { summary: "Posted" } })], people, [], london);
    expect(row.comment).toBe("");
    expect(toCsv([[row.comment]])).toBe('﻿""\r\n');
  });
});

describe("auditCsv", () => {
  const header = { supplier: "=Ashgrove Facilities", invoiceNumber: "AFM-0198", amount: "£4,320.00", status: "Flagged", arrived: "By email from accounts@ashgrove.example.test, 1 Dec 2026 09:00:00", exportedBy: "Sam Longworth (admin)", exportedAtUtc: "2026-12-07T10:00:00.000Z", exportedAtLondon: "7 Dec 2026 10:00:00", sample: true };

  it("header rows, then the column headings, then one row per event", () => {
    const csv = auditCsv(header, buildExportRows([ev("09:00:00", "invoice.received", { detail: { summary: "Received by email" } })], people, [], london));
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe('"Audit trail","Sample data"');
    expect(lines[1]).toBe("\"Supplier\",\"'=Ashgrove Facilities\""); // neutralised, even in the header
    expect(lines.slice(2, 8)).toEqual(['"Invoice number","AFM-0198"', '"Amount","£4,320.00"', '"Current status","Flagged"', '"Arrived","By email from accounts@ashgrove.example.test, 1 Dec 2026 09:00:00"', '"Exported by","Sam Longworth (admin)"', '"Exported at","2026-12-07T10:00:00.000Z (7 Dec 2026 10:00:00 London)"']);
    expect(lines[9]).toBe(COLUMNS.map((c) => `"${c}"`).join(","));
    expect(lines[10]).toBe('"2026-12-01T09:00:00.000Z","L:09:00:00","Received","Received by email","System","","Processing",""'); // the status labels are the app's own ("received" shows as "Processing")
  });

  it("never exports an event's raw payload: only its own summary line", () => {
    const csv = auditCsv(
      header,
      buildExportRows(
        [ev("09:00:00", "invoice.bank_verified", { actor_type: "user", actor_id: SAM, detail: { summary: "Bank details verified: sort code 99-01-03, account ending 0039", account_number: "90010039", token: "secret-token", verification_id: "v1" } })],
        people,
        [],
        london,
      ),
    );
    expect(csv).toContain("account ending 0039");
    for (const leak of ["90010039", "secret-token", "verification_id", "v1\""]) expect(csv).not.toContain(leak);
  });
});

describe("exportFileName", () => {
  it("clearpost-audit-<number>-<date>.csv, with only safe characters", () => {
    expect(exportFileName("AFM-0198", "2026-12-07")).toBe("clearpost-audit-AFM-0198-2026-12-07.csv");
    expect(exportFileName("INV/2026 #12", "2026-12-07")).toBe("clearpost-audit-INV-2026-12-2026-12-07.csv");
    expect(exportFileName('../"evil"\r\n', "2026-12-07")).toBe("clearpost-audit-..-evil-2026-12-07.csv");
    expect(exportFileName(null, "2026-12-07")).toBe("clearpost-audit-no-number-2026-12-07.csv");
  });
});

describe("pairComments (shared by the screen and the export)", () => {
  it("returns comments in the events' own order, whatever order they come in, matching the export", () => {
    const events = [
      ev("10:00:00", "invoice.approved", { actor_type: "user", actor_id: SAM }),
      ev("09:00:00", "invoice.held", { actor_type: "user", actor_id: SAM, detail: { note: true } }),
      ev("09:30:00", "invoice.held", { actor_type: "user", actor_id: SAM, detail: { note: true } }),
    ];
    const sources = [
      { eventTypes: ["invoice.held"], actorId: SAM, at: "2026-12-01T09:00:00.100Z", text: "first hold" },
      { eventTypes: ["invoice.held"], actorId: SAM, at: "2026-12-01T09:30:00.100Z", text: "second hold" },
      { eventTypes: ["invoice.approved"], actorId: SAM, at: "2026-12-01T10:00:00.050Z", text: "ok to pay" },
    ];
    expect(pairComments(events, sources)).toEqual(["ok to pay", "first hold", "second hold"]);
    // The export (oldest first) carries the same comments.
    expect(buildExportRows(events, people, sources, london).map((r) => r.comment)).toEqual(["first hold", "second hold", "ok to pay"]);
    // With nothing kept for an event that says it had a note, both say so.
    expect(pairComments([events[1]], [])).toEqual([COMMENT_NOT_KEPT]);
  });
});

describe("arrivalText: how an invoice arrived", () => {
  const when = (iso: string) => `at ${iso.slice(11, 16)}`;
  it("by email, with the sender while it is kept", () => {
    expect(arrivalText({ source: "email", receivedAt: "2026-12-09T19:14:42Z", uploader: null, from: "accounts@supplier.example.test" }, when)).toBe("By email from accounts@supplier.example.test, at 19:14");
    expect(arrivalText({ source: "email", receivedAt: "2026-12-09T19:14:42Z", uploader: null, from: null }, when)).toBe("By email, at 19:14");
  });
  it("uploaded, with the person's name; never says uploaded for an emailed invoice", () => {
    expect(arrivalText({ source: "upload", receivedAt: "2026-12-07T23:16:08Z", uploader: "Sam Longworth", from: null }, when)).toBe("Uploaded by Sam Longworth, at 23:16");
    expect(arrivalText({ source: "upload", receivedAt: "2026-12-07T23:16:08Z", uploader: null, from: null }, when)).toBe("Uploaded by a team member, at 23:16");
    expect(arrivalText({ source: "email", receivedAt: "2026-12-09T19:14:42Z", uploader: "Sam Longworth", from: null }, when)).not.toContain("Uploaded");
  });
});
