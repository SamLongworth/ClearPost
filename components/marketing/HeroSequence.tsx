"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";

// The hero's animated example: one invoice, followed through four steps in about thirty seconds. HTML and CSS only (no
// video, no images); the timeline lives in marketing.css. Fictional supplier, fixture numbers, the product's own
// Chip and Button. Without JavaScript, and under prefers-reduced-motion, it shows its final frame, which is complete
// on its own. The frame is always laid out in full, so nothing moves the page while it plays.

const CAPTIONS = ["An invoice arrives by email", "Clearpost reads it", "And checks it against your records", "Nothing posts until someone approves"];

const READ: [string, string][] = [
  ["Supplier", "Ashgrove Facilities Management"],
  ["Invoice date", "28 Nov 2026"],
  ["Net", "3,600.00"],
  ["VAT", "720.00"],
  ["Total", "4,320.00"],
];

const CHECKS: { label: string; pass: boolean }[] = [
  { label: "Duplicate invoice", pass: true },
  { label: "Supplier matched in Xero", pass: true },
  { label: "Net plus VAT equals gross", pass: true },
  { label: "Bank details match supplier record", pass: false },
  { label: "Date, VAT rate and currency", pass: true },
];

const DESCRIPTION =
  "Animated example, sample data. An invoice from Ashgrove Facilities Management arrives by email. Clearpost reads the supplier, date, net, VAT and total. It then runs five checks; four pass and the bank details check fails, because the account on file ends 0004 and the invoice shows 0048. The Approve button stays disabled and the invoice waits for a named approver.";

type Mode = "static" | "play" | "pause";

export function HeroSequence() {
  const [mode, setMode] = useState<Mode>("static");

  // Animation starts only once JavaScript runs and the visitor has not asked for reduced motion.
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setMode(query.matches ? "static" : "play");
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  return (
    <div className="mk-seq" data-mode={mode}>
      <div role="img" aria-label={DESCRIPTION}>
        <div className="sq-fade">
          <div className="sq-captions">
            {CAPTIONS.map((c, i) => (
              <p key={c} className={`sq-cap sq-cap${i + 1}`}>
                {c}
              </p>
            ))}
          </div>

          <div className="sq-stage">
            <div className="sq-left">
              <div className="sq-card sq-invoice">
                <p className="sq-from">Email from accounts@ashgrove.example</p>
                <p className="sq-supplier">Ashgrove Facilities Management</p>
                <p className="sq-number">Invoice AFM-0198</p>
                <p className="sq-total">Total £4,320.00</p>
              </div>

              <div className="sq-approval">
                <div className="sq-btn">
                  <Button variant="primary" disabled tabIndex={-1} className="sq-approve">
                    Approve and post draft bill to Xero
                  </Button>
                </div>
                <p className="sq-held">A flagged invoice cannot be approved. Resolve the failed check first.</p>
                <p className="sq-approver">
                  <span className="sq-approver-label">Named approver:</span> Rachel Hartley
                </p>
              </div>
            </div>

            <div className="sq-right">
              <div className="sq-card sq-panel sq-panelA">
                <p className="sq-panel-title">What Clearpost read</p>
                {READ.map(([label, value], i) => (
                  <div key={label} className={`sq-row sq-a${i + 1}`}>
                    <span className="sq-label">{label}</span>
                    <span className="sq-value">{value}</span>
                  </div>
                ))}
              </div>

              <div className="sq-card sq-panel sq-panelB">
                <p className="sq-panel-title">Checks</p>
                {CHECKS.map((c, i) => (
                  <div key={c.label} className="sq-check">
                    <div className="sq-row">
                      <span className="sq-label sq-label-check">{c.label}</span>
                      <span className="sq-chips">
                        <span className={`sq-neutral sq-n${i + 1}`}>
                          <Chip tone="neutral">Checking</Chip>
                        </span>
                        <span className={`sq-result sq-r${i + 1}`}>
                          <Chip tone={c.pass ? "ready" : "flagged"}>{c.pass ? "Passed" : "Failed"}</Chip>
                        </span>
                      </span>
                    </div>
                    {!c.pass && <p className="sq-reason">Account on file ends 0004. Invoice shows 0048.</p>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mk-seq-foot">
        {mode !== "static" && (
          <button type="button" className="mk-seq-pause" aria-pressed={mode === "pause"} onClick={() => setMode((m) => (m === "pause" ? "play" : "pause"))}>
            {mode === "pause" ? "Play animation" : "Pause animation"}
          </button>
        )}
        <span className="mk-seq-tag">Sample data</span>
      </div>
    </div>
  );
}
