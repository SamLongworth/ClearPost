import { appear, draw, during, kf, letter, press, HOLD } from "@/lib/marketing/keyframes";
import { exportFileName } from "@/modules/ap/auditExport";

/*
  The features section's four illustrations (docs/LANDING_PAGE_SPEC.md section 6). Purpose-built drawings in the
  site's own style, not the app's components or crops of it; every name and number is invented sample data. The
  markup is the finished state; MotionRunner plays the keyframes in data-kf (opacity and transform only) while the tile is at least half in view. Each illustration is aria-hidden: the tile's headline
  and line are the accessible content. Every element sits where it ends up from the first frame, so nothing moves
  the layout.
*/

// (a) Changed bank details, held. ---------------------------------------------------------------------------------
export const BANK_LOOP = 8000;
const BANK_ON_FILE = { sort: "20-41-77", account: "6612 0453" };
const BANK_ON_INVOICE = { sort: "20-41-77", account: "8312 4409" };

export function BankIllustration() {
  const L = BANK_LOOP;
  const typed = BANK_ON_INVOICE.sort + BANK_ON_INVOICE.account;
  const typeAt = (i: number) => 400 + i * 120;
  const typingEnds = typeAt(typed.length - 1) + 40;
  const differs = [...BANK_ON_INVOICE.account].map((c, i) => c !== " " && c !== BANK_ON_FILE.account[i]);
  const diffOrder = differs.map((d, i) => (d ? i : -1)).filter((i) => i >= 0);
  const highlightAt = (i: number) => typingEnds + 260 + diffOrder.indexOf(i) * 120;
  const chipAt = highlightAt(diffOrder[diffOrder.length - 1]) + 350 + 170;
  const out = chipAt + 350 + HOLD;
  const chars = (text: string, offset: number) =>
    [...text].map((c, i) => (
      <span key={i} className="mk-ill-char" data-kf={letter(L, typeAt(offset + i), { out })}>
        {c}
      </span>
    ));
  return (
    <div className="mk-ill mk-ill-bank" aria-hidden="true">
      <div className="mk-ill-card">
        <div className="mk-ill-bank-row">
          <span className="mk-ill-label">On file</span>
          <div className="mk-ill-bank-fields">
            <span className="mk-ill-sub">Sort code</span>
            <span className="mk-ill-sub">Account</span>
            <span className="mk-ill-mono">{BANK_ON_FILE.sort}</span>
            <span className="mk-ill-mono">{BANK_ON_FILE.account}</span>
          </div>
        </div>
        <div className="mk-ill-bank-row">
          <span className="mk-ill-label">On invoice</span>
          <div className="mk-ill-bank-fields">
            <span className="mk-ill-sub">Sort code</span>
            <span className="mk-ill-sub">Account</span>
            <span className="mk-ill-mono">{chars(BANK_ON_INVOICE.sort, 0)}</span>
            <span className="mk-ill-mono">
              {[...BANK_ON_INVOICE.account].map((c, i) => (
                <span key={i} className="mk-ill-char-wrap">
                  {differs[i] && <span className="mk-ill-diff" data-kf={appear(L, highlightAt(i), out, { from: "scale(0.6)" })} />}
                  <span className="mk-ill-char" data-kf={letter(L, typeAt(BANK_ON_INVOICE.sort.length + i), { out })}>
                    {c}
                  </span>
                </span>
              ))}
            </span>
          </div>
        </div>
        <span className="mk-ill-chip mk-ill-chip-danger" data-kf={appear(L, chipAt, out)}>
          Held: confirm by phone
        </span>
      </div>
    </div>
  );
}

// (b) A printable record of every invoice. --------------------------------------------------------------------------
export const AUDIT_LOOP = 8500;
const AUDIT_ROWS = [
  { time: "09:12", what: "Received", who: "Clearpost" },
  { time: "09:13", what: "Bank details held", who: "Clearpost" },
  { time: "10:42", what: "Verified by phone", who: "T. Hartley" },
  { time: "11:05", what: "Approved", who: "R. Haynes" },
];

// Named exactly as the real export names it (invoice number, then the London date of the export).
const AUDIT_DATE = "2026-11-24";
const AUDIT_FILE = exportFileName("AFM-0198", AUDIT_DATE);
// Where a narrow tile wraps the name: before the date, never inside it.
const AUDIT_FILE_BREAK = AUDIT_FILE.lastIndexOf(AUDIT_DATE);

export function AuditIllustration() {
  const L = AUDIT_LOOP;
  const rowAt = (i: number) => 400 + i * 130;
  const p1 = 1500;
  const printPress = p1 + 450;
  const p2 = printPress + 550;
  const csvPress = p2 + 450;
  const progressAt = csvPress + 250;
  const fileAt = progressAt + 700;
  const out = fileAt + 350 + HOLD;
  const pointer = (from: number, to: number) =>
    kf([
      [0, { opacity: 0, transform: "translate(10px, 10px)" }],
      [from, { opacity: 0, transform: "translate(10px, 10px)" }],
      [from + 350, { opacity: 1, transform: "translate(0px, 0px)" }],
      [to, { opacity: 1, transform: "translate(0px, 0px)" }],
      [to + 250, { opacity: 0, transform: "translate(0px, 0px)" }],
      [L, { opacity: 0, transform: "translate(10px, 10px)" }],
    ]);
  return (
    <div className="mk-ill mk-ill-audit" aria-hidden="true">
      <div className="mk-ill-card">
        <p className="mk-ill-title">Audit trail AFM-0198</p>
        <ol className="mk-ill-rows">
          {AUDIT_ROWS.map((r, i) => (
            <li key={r.time} className="mk-ill-audit-row" data-kf={appear(L, rowAt(i), out)}>
              <span className="mk-ill-mono">{r.time}</span>
              <span>{r.what}</span>
              <span className="mk-ill-sub">{r.who}</span>
            </li>
          ))}
        </ol>
        <div className="mk-ill-actions">
          <span className="mk-ill-button-wrap">
            <span className="mk-ill-button" data-kf={press(L, printPress)}>
              Print view
            </span>
            <Pointer kfs={pointer(p1, p2 - 300)} />
          </span>
          <span className="mk-ill-button-wrap">
            <span className="mk-ill-button" data-kf={press(L, csvPress)}>
              Download CSV
            </span>
            <Pointer kfs={pointer(p2, out)} />
          </span>
        </div>
        <span className="mk-ill-progress" data-kf={draw(L, progressAt, out, "X", 600)} />
        <span className="mk-ill-chip mk-ill-file" data-kf={appear(L, fileAt, out)}>
          <span className="mk-ill-file-name">
            <span>{AUDIT_FILE.slice(0, AUDIT_FILE_BREAK)}</span>
            <wbr />
            <span>{AUDIT_FILE.slice(AUDIT_FILE_BREAK)}</span>
          </span>
          <Tick />
        </span>
      </div>
    </div>
  );
}

// (c) Approved by a named person, then posted. ----------------------------------------------------------------------
export const STEPS_LOOP = 8000;
const STEPS = ["Invoice received", "Five checks run", "Approved by R. Haynes", "Draft bill created in Xero"];

export function StepsIllustration() {
  const L = STEPS_LOOP;
  const tickAt = (i: number) => 300 + i * 750;
  const lineAt = (i: number) => tickAt(i) + 300;
  const out = tickAt(STEPS.length - 1) + 350 + HOLD;
  return (
    <div className="mk-ill mk-ill-steps" aria-hidden="true">
      <ol className="mk-ill-card mk-ill-steplist">
        {STEPS.map((s, i) => (
          <li key={s} className="mk-ill-step">
            <span className="mk-ill-node">
              <span className="mk-ill-node-tick" data-kf={appear(L, tickAt(i), out, { from: "scale(0.4)" })}>
                <Tick />
              </span>
            </span>
            {i < STEPS.length - 1 && <span className="mk-ill-link" data-kf={draw(L, lineAt(i), out, "Y")} />}
            <span className="mk-ill-step-text">{s}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// (d) Find any invoice by supplier or number. ----------------------------------------------------------------------
export const SEARCH_LOOP = 8000;
const QUERY = "Ashgrove";
const RESULTS = [
  { ref: "AFM-0198", supplier: "Ashgrove Facilities Management", status: "Flagged", tone: "danger" },
  { ref: "AFM-0187", supplier: "Ashgrove Facilities Management", status: "Posted", tone: "neutral" },
  { ref: "AFM-0176", supplier: "Ashgrove Facilities Management", status: "Posted", tone: "neutral" },
];

export function SearchIllustration() {
  const L = SEARCH_LOOP;
  const n = QUERY.length;
  const typeAt = (i: number) => 400 + i * 150;
  const rowAt = (i: number) => typeAt(n - 1) + 250 + i * 130;
  const out = rowAt(RESULTS.length - 1) + 350 + HOLD;
  const goneAt = (i: number) => out + (n - 1 - i) * 110; // backspaced from the end
  // Caret k sits after k letters: visible while exactly k letters show.
  const caretIntervals = (k: number): [number, number][] => {
    const typing: [number, number] = [k === 0 ? 0 : typeAt(k - 1) + 40, k === n ? goneAt(n - 1) + 40 : typeAt(k) + 40];
    if (k === n) return [typing];
    const back: [number, number] = [goneAt(k) + 40, k === 0 ? L : goneAt(k - 1) + 40];
    return [typing, back];
  };
  return (
    <div className="mk-ill mk-ill-search" aria-hidden="true">
      <div className="mk-ill-card">
        <div className="mk-ill-field">
          <span className="mk-ill-caret mk-ill-caret-start" data-kf={during(L, caretIntervals(0))} />
          {[...QUERY].map((c, i) => (
            <span key={i} className="mk-ill-char-wrap">
              <span className="mk-ill-char" data-kf={letter(L, typeAt(i), { gone: goneAt(i) })}>
                {c}
              </span>
              <span className={`mk-ill-caret${i === n - 1 ? " mk-ill-caret-final" : ""}`} data-kf={during(L, caretIntervals(i + 1))} />
            </span>
          ))}
        </div>
        <ol className="mk-ill-rows">
          {RESULTS.map((r, i) => (
            <li key={r.ref} className="mk-ill-result" data-kf={appear(L, rowAt(i), out)}>
              <span className="mk-ill-result-top">
                <span className="mk-ill-mono">{r.ref}</span>
                <span className={`mk-ill-chip mk-ill-chip-${r.tone}`}>{r.status}</span>
              </span>
              <span className="mk-ill-sub">{r.supplier}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function Tick() {
  return (
    <svg className="mk-ill-tick" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7.5l2.5 2.5L11 4.5" />
    </svg>
  );
}

function Pointer({ kfs }: { kfs: string }) {
  return (
    <svg className="mk-ill-pointer" data-kf={kfs} width="16" height="20" viewBox="0 0 16 20">
      <path d="M1 1v15l4-4 3 7 3-1.5-3-6.5h6z" fill="#14181f" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}
