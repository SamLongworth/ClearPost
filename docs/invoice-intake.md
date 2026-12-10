# Invoice intake: how a file becomes an invoice

Operator notes for uploads (Week 2, Day 2). Forwarded email uses the same checks and is described in `inbound-email.md`.

## What is accepted

PDF, PNG or JPEG, up to 10 MB each, up to 10 files per upload. PDFs can have up to 15 pages. Images under 10 KB, or whose longest side is under 300 pixels, are treated as signatures and logos and refused. The limits live in `lib/intake/limits.ts`.

The browser's claim about a file (its name and type) is checked first, but the stored bytes are always checked again: a file is identified by its content, not its name.

## The upload, step by step

1. **Start** (`POST /api/invoices/upload/start`). The browser lists the files it wants to send. For each acceptable file the server picks the storage path (`<tenant_id>/<invoice_id>`) and returns a one-time signed upload token for that path only. Viewers are refused.
2. **Upload straight to storage.** The file goes from the browser to the private `invoices` bucket, not through our server, so large scans are not limited by the host's request size. The bucket itself refuses other file types and anything over 10 MB, and a token cannot overwrite an existing file or be used for another path.
3. **Complete** (`POST /api/invoices/upload/complete`). The server confirms the file arrived, creates the invoice as the signed-in user (so the database enforces role and two-step verification), writes an `invoice.uploaded` audit event, and queues the `invoice.intake` job.
4. **Intake job** (`modules/ap/pipeline/intake.ts`). Downloads the file, takes its SHA-256 hash, then:
   - **Same file already held** (same tenant, same hash): the later copy is flagged "Same file as an earlier invoice", an `invoice.duplicate_detected` event links to the original, and the file is never read again or sent to a model.
   - **Unreadable or unacceptable** (damaged or incomplete PDF, password protected, over 15 pages, not really a PDF/PNG/JPEG): the invoice goes to Needs review with a plain-English reason shown in the Checks column, and an `invoice.unreadable` event is written.
   - **Otherwise**: the page count is recorded, an `invoice.received` event is written, the invoice becomes `extracting`, and an `invoice.extract` job is queued. Extraction is described in `extraction.md`.

Two identical files arriving at the same moment are resolved deterministically: the earlier-received one stands and the later one is the duplicate.

## Safety net

An uploaded invoice whose intake job never ran (for example the server stopped between saving it and queueing the job) is queued again by the cron worker after ten minutes. Intake is safe to run twice.

## Things an operator may see

| What you see | Meaning |
| --- | --- |
| Row says "Reading document", status Processing | Intake finished; the document is waiting to be read (or the AI spending limit has paused it). |
| "Duplicate file, not read" | The same file was already uploaded; open the original. |
| "File not read" with a reason | The file was damaged, protected, too long or the wrong type. Ask for a fresh copy. |
| Upload dialog: "Your session needs attention" | The sign-in or two-step verification expired. Reload the page. |

Orphans: if a browser uploads a file but never completes, the file stays in storage with no invoice row. The Week 3 retention job sweeps these.
