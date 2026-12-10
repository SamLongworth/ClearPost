// The landing page says approval is held while a bank-details change is unconfirmed. The database enforces it
// (why_cannot_approve, pgTAP 140 and 160); this proves the screen shows the Approve button as disabled, with
// the reason beside it, rather than leaving it clickable.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DecisionPanel } from "@/modules/ap/components/DecisionPanel";

const base = {
  invoiceId: "inv-1",
  canDecide: true,
  overrideNeeded: false,
  canSendBack: true,
  onHold: null,
  open: true,
  assignee: null,
  approvers: [],
  bankVerify: { allowed: true, reason: null },
  xeroChange: null,
  failed: false,
};

function approveButton(html: string): string {
  const m = html.match(/<button[^>]*>Approve and post draft bill to Xero<\/button>/);
  if (!m) throw new Error("Approve button not found");
  return m[0];
}

describe("Approve during a bank-details hold", () => {
  it("is disabled, styled as disabled, and shows the reason", () => {
    const reason = "Bank details changed: verify them with the supplier first.";
    const html = renderToStaticMarkup(createElement(DecisionPanel, { ...base, approveBlocker: reason }));
    const btn = approveButton(html);
    expect(btn).toMatch(/\sdisabled(=""|\s|>)/);
    expect(btn).toContain("disabled:bg-disabled");
    expect(html).toContain(reason);
    expect(html).toContain("Verify bank details");
  });

  it("is enabled when nothing blocks it", () => {
    const html = renderToStaticMarkup(createElement(DecisionPanel, { ...base, approveBlocker: null }));
    expect(approveButton(html)).not.toContain(' disabled=""');
  });
});
