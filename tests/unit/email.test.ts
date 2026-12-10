// Emails: exactly the invoice number, the supplier name and one open-only link, in fixed wording. Never
// amounts, bank details, document content or attachments. Synthetic values only.
import { describe, expect, it } from "vitest";
import { appBase, EmailConfigError, invoiceLink, isOpenOnlyLink, portalLink } from "@/lib/email/links";
import { sendEmail, transportFromEnv } from "@/lib/email/send";
import { EmailContentError, renderEmail } from "@/lib/email/templates";

const BASE = "https://app.clearpost.example";
const REQ = "3f6c1a52-8d4e-4b7a-9c21-5e0f7d8a9b10";
const INV = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const data = { invoiceNumber: "BW-10442", supplier: "Brightwell Packaging Ltd", link: portalLink(BASE, REQ) };
const FOOTER = "You need to sign in to Clearpost with two-step verification to see it. This email cannot approve or reject anything, and replies are not read.";

describe("the templates, exactly", () => {
  it("request arrived (to the budget holder)", () => {
    expect(renderEmail({ template: "approval_requested", data })).toEqual({
      subject: "Approval requested: invoice BW-10442 from Brightwell Packaging Ltd",
      text: `An invoice has been sent to you for approval.\n\nInvoice: BW-10442\nSupplier: Brightwell Packaging Ltd\n\nOpen it in Clearpost to approve or reject it:\n${BASE}/portal/${REQ}\n\n${FOOTER}\n`,
      link: `${BASE}/portal/${REQ}`,
    });
  });

  it("cancellation notice (to the budget holder)", () => {
    expect(renderEmail({ template: "approval_cancelled", data })).toEqual({
      subject: "No longer needed: approval of invoice BW-10442 from Brightwell Packaging Ltd",
      text: `A request for your approval was cancelled, so there is nothing for you to do.\n\nInvoice: BW-10442\nSupplier: Brightwell Packaging Ltd\n\nYour approval requests in Clearpost:\n${BASE}/portal/${REQ}\n\n${FOOTER}\n`,
      link: `${BASE}/portal/${REQ}`,
    });
  });

  it("decision made (to the requester), approved and rejected", () => {
    const d = { ...data, link: invoiceLink(BASE, INV) };
    expect(renderEmail({ template: "approval_decided", data: d, outcome: "approved" })).toEqual({
      subject: "Invoice BW-10442 from Brightwell Packaging Ltd was approved",
      text: `An invoice you sent for approval was approved.\n\nInvoice: BW-10442\nSupplier: Brightwell Packaging Ltd\n\nOpen it in Clearpost:\n${BASE}/review-queue/${INV}\n\n${FOOTER}\n`,
      link: `${BASE}/review-queue/${INV}`,
    });
    expect(renderEmail({ template: "approval_decided", data: d, outcome: "rejected" }).subject).toBe("Invoice BW-10442 from Brightwell Packaging Ltd was rejected");
  });

  it("missing number or supplier get fixed wording", () => {
    const r = renderEmail({ template: "approval_requested", data: { invoiceNumber: null, supplier: "  ", link: data.link } });
    expect(r.subject).toBe("Approval requested: invoice (no invoice number) from (supplier not read)");
  });
});

describe("nothing else can get into an email", () => {
  it.each([["gross", 1234.56], ["amount", "£1,234.56"], ["bank", "Sort code 99-01-23"], ["display", "account ending 5678"], ["attachment", "invoice.pdf"], ["html", "<b>x</b>"]])(
    "an extra field (%s) is refused",
    (key, value) => {
      const bad = { ...data, [key]: value } as unknown as typeof data;
      expect(() => renderEmail({ template: "approval_requested", data: bad })).toThrow(EmailContentError);
    },
  );

  it("a supplier name cannot add lines or headers", () => {
    const r = renderEmail({ template: "approval_requested", data: { ...data, supplier: "Acme Ltd\r\nBcc: someone@example.test Line" } });
    // One line, and the address is removed too (security review, finding 9).
    expect(r.subject).toBe("Approval requested: invoice BW-10442 from Acme Ltd Bcc: [link removed] Line");
    expect(r.text.split("\n").filter((l) => l.startsWith("Supplier: "))).toEqual(["Supplier: Acme Ltd Bcc: [link removed] Line"]);
    expect(r.subject).not.toMatch(/[\r\n]/);
  });

  it("long values are cut to a bounded length", () => {
    const r = renderEmail({ template: "approval_requested", data: { ...data, supplier: "x".repeat(500) } });
    expect(r.text).toContain(`Supplier: ${"x".repeat(59)}…\n`); // 60 characters (finding 9)
  });
});

describe("links only open a page", () => {
  it("budget holders get the portal; requesters get their invoice screen; nothing else", () => {
    expect(portalLink(BASE, REQ)).toBe(`${BASE}/portal/${REQ}`);
    expect(invoiceLink(BASE, INV)).toBe(`${BASE}/review-queue/${INV}`);
    expect(() => portalLink(BASE, "approve")).toThrow(EmailConfigError);
    expect(() => portalLink(BASE, `${REQ}?approve=1`)).toThrow(EmailConfigError);
  });

  it.each([
    [`${BASE}/portal/${REQ}?action=approve`, "a query string"],
    [`${BASE}/portal/${REQ}#approve`, "a fragment"],
    [`${BASE}/portal/${REQ}/approve`, "an action path"],
    [`${BASE}/api/portal/${REQ}`, "an API route"],
    [`https://evil.example/portal/${REQ}`, "another host"],
    [`${BASE}/portal/not-an-id`, "no id"],
  ])("%s is not an open-only link (%s)", (link) => {
    expect(isOpenOnlyLink(link, BASE)).toBe(false);
  });

  it("the base address comes from APP_BASE_URL and must be a plain http(s) address", () => {
    expect(appBase({ APP_BASE_URL: "https://app.clearpost.example/" })).toBe(BASE);
    expect(appBase({ APP_BASE_URL: "http://localhost:3000" })).toBe("http://localhost:3000");
    for (const bad of [undefined, "", "ftp://x.example", "https://x.example/?a=1", "https://user:pw@x.example", "not a url"]) {
      expect(() => appBase({ APP_BASE_URL: bad }), String(bad)).toThrow(/^APP_BASE_URL is missing/);
    }
  });
});

describe("sendEmail", () => {
  function fakeService() {
    const rows: Record<string, unknown>[] = [];
    const service = {
      from: (table: string) => ({
        insert: (row: Record<string, unknown>) => {
          expect(table).toBe("email_outbox");
          rows.push(row);
          return { select: () => ({ single: async () => ({ data: { id: "row-1" }, error: null }) }) };
        },
      }),
    };
    return { service: service as never, rows };
  }
  const base = { tenantId: "t1", to: { userId: "u1", address: "holly@example.test" }, invoiceId: INV, requestId: REQ, base: BASE };

  it("records the rendered email in the outbox and sends nothing; no attachment field exists", async () => {
    const { service, rows } = fakeService();
    expect(await sendEmail(service, { ...base, template: "approval_requested", data }, "outbox")).toBe("row-1");
    expect(Object.keys(rows[0]).sort()).toEqual(["body_text", "dedupe_key", "error", "invoice_id", "link", "request_id", "state", "subject", "template", "tenant_id", "to_address", "to_user_id"]);
    expect(rows[0]).toMatchObject({ state: "outbox", template: "approval_requested", to_address: "holly@example.test", link: `${BASE}/portal/${REQ}` });
  });

  it("refuses a link that is not an open-only Clearpost page", async () => {
    const { service, rows } = fakeService();
    await expect(sendEmail(service, { ...base, template: "approval_requested", data: { ...data, link: `${BASE}/portal/${REQ}?approve=1` } }, "outbox")).rejects.toThrow(EmailConfigError);
    expect(rows).toEqual([]);
  });

  it("refuses an unusable address", async () => {
    const { service } = fakeService();
    await expect(sendEmail(service, { ...base, to: { userId: "u1", address: "Holly <holly@example.test>" }, template: "approval_requested", data }, "outbox")).rejects.toThrow(EmailConfigError);
  });

  it("outbox by default; postmark only with its token and sender; anything else is a configuration error, never a silent drop", () => {
    expect(transportFromEnv({})).toBe("outbox");
    expect(transportFromEnv({ EMAIL_TRANSPORT: "outbox" })).toBe("outbox");
    expect(() => transportFromEnv({ EMAIL_TRANSPORT: "postmark" })).toThrow(EmailConfigError);
    expect(transportFromEnv({ EMAIL_TRANSPORT: "postmark", POSTMARK_SERVER_TOKEN: "00000000-0000-4000-8000-000000000000", POSTMARK_FROM_ADDRESS: "notifications@clearpost.example" })).toBe("postmark");
    expect(() => transportFromEnv({ EMAIL_TRANSPORT: "smtp" })).toThrow(EmailConfigError);
  });
});

describe("the invitation", () => {
  const TOKEN = "ab".repeat(28);
  it("carries only the organisation's name and the one-time link", async () => {
    const { invitationLink } = await import("@/lib/email/links");
    const link = invitationLink(BASE, TOKEN);
    expect(link).toBe(`${BASE}/auth/accept?token_hash=${TOKEN}&type=invite`);
    const r = renderEmail({ template: "budget_holder_invitation", data: { orgName: "Other Co Ltd", link } });
    expect(r.subject).toBe("You have been invited to approve invoices for Other Co Ltd");
    expect(r.text).toBe(
      `Other Co Ltd has invited you to approve invoices in Clearpost.\n\nAccept the invitation to sign in. If you are new to Clearpost, you will set a password and set up two-step verification:\n${link}\n\nThe link works once and expires after 24 hours. If you were not expecting this, you can ignore this email.\n`,
    );
    expect(() => renderEmail({ template: "budget_holder_invitation", data: { orgName: "X", link, department: "Marketing" } as never })).toThrow(EmailContentError);
  });

  it("only an invitation link of exactly that shape is accepted for an invitation", async () => {
    const { invitationLink, isInvitationLink } = await import("@/lib/email/links");
    expect(isInvitationLink(invitationLink(BASE, TOKEN), BASE)).toBe(true);
    for (const bad of [`${BASE}/auth/accept?token_hash=${TOKEN}&type=invite&next=/x`, `https://evil.example/auth/accept?token_hash=${TOKEN}&type=invite`, `${BASE}/portal/${REQ}`, `${BASE}/auth/accept?token_hash=XYZ&type=invite`]) {
      expect(isInvitationLink(bad, BASE), bad).toBe(false);
    }
    expect(() => invitationLink(BASE, "not-a-token")).toThrow(EmailConfigError);
    // A re-added budget holder gets a one-time sign-in link of the same shape; nothing else is accepted.
    expect(invitationLink(BASE, TOKEN, "magiclink")).toBe(`${BASE}/auth/accept?token_hash=${TOKEN}&type=magiclink`);
    expect(isInvitationLink(invitationLink(BASE, TOKEN, "magiclink"), BASE)).toBe(true);
    // A password reset (0044) uses the same one-time shape; any other type is still refused.
    expect(isInvitationLink(`${BASE}/auth/accept?token_hash=${TOKEN}&type=recovery`, BASE)).toBe(true);
    expect(isInvitationLink(`${BASE}/auth/accept?token_hash=${TOKEN}&type=signup`, BASE)).toBe(false);
    expect(isInvitationLink(`${BASE}/auth/accept?token_hash=${TOKEN}&type=email_change`, BASE)).toBe(false);
  });
});
