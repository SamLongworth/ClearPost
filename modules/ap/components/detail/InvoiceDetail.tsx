import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClasses } from "@/components/ui/Button";
import { Chip, type ChipTone } from "@/components/ui/Chip";
import { formatDate, formatDateTime } from "@/lib/format";
import { COMMENT_NOT_KEPT } from "@/modules/ap/auditExport";
import type { DetailCheck, ExtractedField } from "@/modules/ap/detail";
import type { InvoiceStatus } from "@/modules/ap/status";

/*
  The invoice detail screen's presentational pieces. They take props and render; every data read, permission
  check and decision stays in the page (app/(shell)/review-queue/[id]/page.tsx). The marketing site renders the
  same pieces with fixture data.
*/

const RESULT_TONE = { pass: "ready", warn: "review", fail: "flagged", na: "neutral" } as const;
const navButton = "inline-flex size-8 items-center justify-center rounded-control border border-frame-line text-on-frame no-underline hover:bg-frame-hover hover:text-on-frame";

/**
 * Next's Link in the app. With `plain` (the marketing site's inert fragments, which must never prefetch or
 * navigate), a plain anchor with the same markup.
 */
function NavLink({ plain, href, className, children, ...rest }: { plain?: boolean; href: string; className?: string; children: ReactNode; "aria-label"?: string }) {
  return plain ? (
    <a href={href} {...rest} className={className}>
      {children}
    </a>
  ) : (
    <Link href={href} {...rest} className={className}>
      {children}
    </Link>
  );
}

export type QueuePosition = { index: number; total: number; prev: string | null; next: string | null };

/** The page's layout: the header band, the fields and actions beside the document, then the action bar. */
export function InvoiceDetailLayout({ band, document, actions, children }: { band: ReactNode; document: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      {band}

      <div className="flex flex-col gap-6 px-4 py-6 sm:px-8 lg:flex-row lg:items-start">
        <section aria-label="Extracted data and actions" className="flex min-w-0 flex-1 flex-col gap-4">
          {children}
        </section>

        {document}
      </div>

      {/* The action bar stays at the bottom of the window: the primary action, and why it is disabled when it is. */}
      {actions !== undefined && <div className="border-t border-line bg-surface px-4 py-3 sm:sticky sm:bottom-0 sm:z-10 sm:px-8">{actions}</div>}
    </div>
  );
}

/** The black header band: where you are, and the four facts that matter most. */
export function InvoiceHeaderBand({
  reference,
  position,
  supplier,
  amount,
  dueDate,
  chips,
  arrival,
  plainLinks,
}: {
  reference: string;
  position: QueuePosition;
  supplier: string | null;
  amount: string;
  dueDate: string | null;
  chips: { tone: ChipTone; label: string }[];
  /** How the invoice arrived: by email (and from whom) or uploaded (and by whom), and when. */
  arrival?: string;
  /** Plain anchors instead of Next's Link: for the marketing site only. */
  plainLinks?: boolean;
}) {
  return (
    <nav aria-label="Invoice" className="bg-frame text-on-frame">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4 text-[12px] sm:px-8">
        <NavLink plain={plainLinks} href="/review-queue" className="font-medium text-on-frame-muted no-underline hover:text-on-frame hover:underline">
          Review queue
        </NavLink>
        <span className="text-on-frame-muted" aria-hidden="true">
          /
        </span>
        <span className="font-mono text-on-frame">{reference}</span>
        <div className="ml-auto flex items-center gap-2">
          {position.index > 0 && <span className="mr-1 tabular-nums text-on-frame-muted">{`${position.index} of ${position.total}`}</span>}
          {position.prev ? (
            <NavLink plain={plainLinks} href={`/review-queue/${position.prev}`} aria-label="Previous invoice" className={navButton}>
              &#8249;
            </NavLink>
          ) : (
            <button type="button" aria-label="Previous invoice" disabled className={`${navButton} cursor-not-allowed text-on-frame-muted opacity-60`}>
              &#8249;
            </button>
          )}
          {position.next ? (
            <NavLink plain={plainLinks} href={`/review-queue/${position.next}`} aria-label="Next invoice" className={navButton}>
              &#8250;
            </NavLink>
          ) : (
            <button type="button" aria-label="Next invoice" disabled className={`${navButton} cursor-not-allowed text-on-frame-muted opacity-60`}>
              &#8250;
            </button>
          )}
        </div>
      </div>
      <dl className="m-0 flex flex-wrap items-end gap-x-10 gap-y-4 px-4 pb-6 pt-3 sm:px-8">
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="text-[12px] text-on-frame-muted">Supplier</dt>
          <dd className="m-0 truncate text-[24px] font-semibold leading-tight tracking-[-0.015em]">{supplier ?? "Unknown supplier"}</dd>
          {supplier && (
            <dd className="m-0">
              <NavLink plain={plainLinks} href={`/review-queue?q=${encodeURIComponent(supplier)}`} className="text-[12px] text-on-frame-muted underline hover:text-on-frame">
                All invoices from this supplier
              </NavLink>
            </dd>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-[12px] text-on-frame-muted">Amount</dt>
          <dd className="m-0 text-[24px] font-semibold leading-tight tracking-[-0.015em] tabular-nums">{amount}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-[12px] text-on-frame-muted">Due</dt>
          <dd className="m-0 text-[15px] font-medium leading-tight tabular-nums">{dueDate ? formatDate(dueDate) : "No due date"}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-[12px] text-on-frame-muted">Status</dt>
          <dd className="m-0 flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <Chip key={c.label} tone={c.tone}>
                {c.label}
              </Chip>
            ))}
          </dd>
        </div>
        {arrival && (
          <div className="flex min-w-0 flex-col gap-1">
            <dt className="text-[12px] text-on-frame-muted">Arrived</dt>
            <dd className="m-0 break-words text-[13px] leading-tight tabular-nums" data-testid="invoice-arrival">
              {arrival}
            </dd>
          </div>
        )}
      </dl>
    </nav>
  );
}

/** The banner above the fields: why an invoice is flagged, why posting failed, or what needs review. */
export function InvoiceBanner({ status, label, error, postingFailure }: { status: InvoiceStatus; label: string | null; error: string | null; postingFailure: string | null }) {
  return (
    <>
      {status === "flagged" && (
        <div role="alert" className="rounded-panel border border-flagged-line bg-flagged-bg px-4 py-3">
          <div className="font-semibold text-flagged-fg">{label ?? "Flagged"}</div>
          {error && <div className="mt-1 leading-normal text-ink-secondary">{error}</div>}
        </div>
      )}
      {status === "failed" && (
        <div role="alert" className="rounded-panel border border-flagged-line bg-flagged-bg px-4 py-3">
          <div className="font-semibold text-flagged-fg">Posting to Xero failed</div>
          <div className="mt-1 leading-normal text-ink-secondary">{postingFailure ?? error ?? "Retry, or send the invoice back to review."}</div>
        </div>
      )}
      {status === "needs_review" && error && (
        <div role="status" className="rounded-panel border border-review-line bg-review-bg px-4 py-3">
          <div className="font-semibold text-review-fg">{label ?? "Needs review"}</div>
          <div className="mt-1 leading-normal text-ink-secondary">{error}</div>
        </div>
      )}
    </>
  );
}

/** Extracted fields and checks, side by side on a wide screen. */
export function FieldsAndChecks({ fields, checks, checksEmpty }: { fields: ExtractedField[]; checks: DetailCheck[]; checksEmpty: string }) {
  return (
    <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
      <ExtractedFieldsPanel fields={fields} />
      <ChecksPanel checks={checks} empty={checksEmpty} />
    </div>
  );
}

export function ExtractedFieldsPanel({ fields }: { fields: ExtractedField[] }) {
  return (
    <section aria-label="Extracted fields" className="rounded-panel border border-line bg-surface">
      <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Extracted fields</h2>
      <dl className="m-0">
        {fields.map((f) => (
          <div key={f.label} className="flex items-center gap-3 border-t border-divider px-4 py-2 first:border-t-0">
            <dt className="flex-[0_0_112px] text-muted">{f.label}</dt>
            <dd className="m-0 min-w-0 flex-1 break-words font-medium tabular-nums">{f.value}</dd>
            {f.conf !== null && (
              <span className="text-[12px] tabular-nums text-muted" title="How sure the reading was (advisory; it never decides the status)">
                {f.conf}%
              </span>
            )}
          </div>
        ))}
      </dl>
    </section>
  );
}

export function ChecksPanel({ checks, empty }: { checks: DetailCheck[]; empty: string }) {
  return (
    <section aria-label="Checks" className="rounded-panel border border-line bg-surface">
      <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Checks</h2>
      {checks.length === 0 ? (
        <p className="m-0 px-4 py-3 text-muted">{empty}</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {checks.map((c) => (
            <li key={c.check} className="flex flex-col gap-1 border-t border-divider px-4 py-2.5 first:border-t-0">
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium">{c.title}</span>
                <Chip tone={RESULT_TONE[c.result]}>{c.resultLabel}</Chip>
              </div>
              {c.result !== "pass" && c.reason && <span className="text-[12px] leading-normal text-muted">{c.reason}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export type AuditEntry = { comment: string | null; when: string; what: string; who: string };

export function AuditTrailPanel({ invoiceId, entries }: { invoiceId: string; entries: AuditEntry[] }) {
  return (
    <section aria-label="Audit trail" className="rounded-panel border border-line bg-surface p-4">
      <div className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="m-0 text-[13px] font-semibold">Audit trail</h2>
        {/* Plain links, not prefetched: opening either one is recorded on this trail. */}
        <div className="ml-auto flex gap-2">
          <a href={`/api/invoices/${invoiceId}/audit`} download className={buttonClasses("secondary", "sm", "no-underline hover:no-underline")}>
            Download CSV
          </a>
          <a href={`/print/invoices/${invoiceId}/audit`} target="_blank" rel="noopener" className={buttonClasses("secondary", "sm", "no-underline hover:no-underline")}>
            Print view
          </a>
        </div>
      </div>
      {entries.length === 0 ? (
        <p className="m-0 text-muted">No events yet.</p>
      ) : (
        <ol className="m-0 flex list-none flex-col p-0">
          {entries.map((a, i) => (
            <li key={i} className="flex gap-3.5 border-t border-divider py-1.5">
              <span className="flex-[0_0_96px] tabular-nums text-muted">{a.when}</span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span>{a.what}</span>
                {a.comment && <span className="whitespace-pre-wrap break-words text-[12px] text-ink-secondary">{a.comment === COMMENT_NOT_KEPT ? a.comment : `Comment: ${a.comment}`}</span>}
              </span>
              <span className="text-[12px] text-muted">{a.who}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * The document, kept in view while the fields and checks scroll beside it. The page passes the file's address;
 * `children`, when given, is shown in its place (the marketing site's fixture document).
 */
export function DocumentPane({ fileUrl, title, children }: { fileUrl: string | null; title: string; children?: ReactNode }) {
  return (
    <section aria-label="Invoice document" className="flex flex-col lg:sticky lg:top-4 lg:w-[540px] lg:shrink-0">
      <div className="flex justify-center rounded-panel border border-line bg-preview-bg p-4">
        {children ??
          (fileUrl ? (
            <iframe
              // #toolbar=0 hides the browser's own PDF toolbar where it supports it (Chrome, Edge); others ignore it.
              src={`${fileUrl}#toolbar=0&navpanes=0&view=FitH`}
              title={title}
              className="h-[70vh] w-full border border-preview-line bg-surface lg:h-[calc(100vh-11rem)]"
            />
          ) : (
            <p className="m-0 py-10 text-muted">No document stored for this invoice.</p>
          ))}
      </div>
    </section>
  );
}

const METHOD_TEXT: Record<string, string> = { phone_known_number: "by phone, on a number already held", in_person: "in person", other: "another way" };

export type VerificationView = { display: string; method: string; by: string | null; at: string; note: string; state: string };

/** Who approved or is assigned, how the bank details were verified, and any hold. The page decides whether to show it. */
export function ApprovalSummary({
  approved,
  assignedTo,
  verification,
  hold,
}: {
  approved: { by: string | null; at: string; postRequested: boolean } | null;
  assignedTo: string | null;
  verification: VerificationView | null;
  hold: { since: string; note: string | null } | null;
}) {
  return (
    <section aria-label="Approval" className="flex flex-col gap-1 rounded-panel border border-line bg-surface px-4 py-3">
      {approved && (
        <p className="m-0">
          Approved by <span className="font-medium">{approved.by}</span> on <span className="tabular-nums">{formatDateTime(approved.at)}</span>
          {approved.postRequested ? ". Posting to Xero requested." : "."}
        </p>
      )}
      {assignedTo !== null && !approved && (
        <p className="m-0">
          Assigned for approval to <span className="font-medium">{assignedTo}</span>.
        </p>
      )}
      {verification && (
        <p className="m-0">
          Bank details ({verification.display}) verified {METHOD_TEXT[verification.method] ?? ""} by{" "}
          <span className="font-medium">{verification.by}</span> on <span className="tabular-nums">{formatDateTime(verification.at)}</span>:{" "}
          {verification.note}
          {verification.state === "pending" ? " (being applied; the checks are running again)" : verification.state === "failed" ? " (could not be applied; verify again)" : ""}
        </p>
      )}
      {hold && (
        <p className="m-0 text-review-fg">
          On hold since <span className="tabular-nums">{formatDateTime(hold.since)}</span>: {hold.note}
        </p>
      )}
    </section>
  );
}

const POSTING_STATE: Record<string, string> = {
  queued: "Queued to post to Xero.",
  working: "Posting to Xero now.",
  created: "Draft bill created in Xero; attaching the document.",
  attached: "Draft bill created in Xero with the document attached.",
  done: "Posted to Xero as a draft bill with the document attached.",
  failed: "Posting to Xero failed.",
};

/** Where posting to Xero has got to. Xero's own message is passed only to those allowed to see it. */
export function PostingPanel({
  state,
  attempt,
  postedAt,
  error,
  adopted,
  xeroDocumentId,
  xeroMessage,
}: {
  state: string;
  attempt: number;
  postedAt: string | null;
  error: string | null;
  adopted: boolean;
  xeroDocumentId: string | null;
  xeroMessage: string | null;
}) {
  return (
    <section aria-label="Posting to Xero" className="flex flex-col gap-1 rounded-panel border border-line bg-surface px-4 py-3">
      <h2 className="m-0 text-[13px] font-semibold">Posting to Xero</h2>
      <p className="m-0">
        {POSTING_STATE[state] ?? "Posting to Xero."}
        {attempt > 1 ? ` Attempt ${attempt}.` : ""}
      </p>
      {postedAt && (
        <p className="m-0 text-muted">
          Posted on <span className="tabular-nums">{formatDateTime(postedAt)}</span>.
        </p>
      )}
      {error && <p className="m-0 text-review-fg">{error}</p>}
      {adopted && <p className="m-0 text-muted">An existing draft in Xero, created by Clearpost earlier, was used rather than a new one.</p>}
      {xeroDocumentId && (
        <p className="m-0 text-[12px] text-muted">
          Xero document <span className="font-mono">{xeroDocumentId}</span>
        </p>
      )}
      {xeroMessage && (
        <div className="mt-1 rounded-control border border-line bg-surface-subtle px-2.5 py-2 text-[12px]">
          <div className="font-medium">Xero said</div>
          <div className="leading-normal text-ink-secondary">{xeroMessage}</div>
        </div>
      )}
    </section>
  );
}
