// Stage D: notification templates, fixed page links, and the Postmark transport (with a fake fetch: nothing here
// ever calls Postmark). Synthetic values only.
import { describe, expect, it } from "vitest";
import { EMAIL_PROMPTED, specsFor } from "@/lib/env/vercelEnvSetup";
import { EmailConfigError, invoiceLink, isOpenOnlyLink, pageLink } from "@/lib/email/links";
import { deliverViaPostmark, isReservedAddress, POSTMARK_API, postmarkConfigFromEnv } from "@/lib/email/postmark";
import { EmailContentError, renderEmail } from "@/lib/email/templates";

const BASE = "https://app.clearpost.example";
const INV = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const TOKEN = "11111111-2222-4333-8444-555555555555";
const CFG = { token: TOKEN, from: "Clearpost <notifications@clearpost.example>", stream: "outbound" };
const facts = { invoiceNumber: "BW-10442", supplier: "Brightwell Packaging Ltd", link: invoiceLink(BASE, INV) };
const OPTIONAL =
  "You need to sign in to Clearpost with two-step verification to see it. This email cannot change anything, and replies are not read. You can turn this kind of email off in Clearpost under Settings, Notifications.";

describe("the stage D templates", () => {
  it("assigned to you", () => {
    expect(renderEmail({ template: "invoice_assigned", data: facts })).toEqual({
      subject: "Assigned to you: invoice BW-10442 from Brightwell Packaging Ltd",
      text: `An invoice has been assigned to you to review and approve.\n\nInvoice: BW-10442\nSupplier: Brightwell Packaging Ltd\n\nOpen it in Clearpost:\n${BASE}/review-queue/${INV}\n\n${OPTIONAL}\n`,
      link: `${BASE}/review-queue/${INV}`,
    });
  });
  it("posting failed: points at the invoice, never Xero's text", () => {
    const r = renderEmail({ template: "posting_failed", data: facts });
    expect(r.subject).toBe("Not posted to Xero: invoice BW-10442 from Brightwell Packaging Ltd");
    expect(r.text).toContain("The reason is shown on the invoice in Clearpost");
  });
  it("the digest: counts only, with plural wording", () => {
    const one = renderEmail({ template: "approval_digest", data: { orgName: "Hartley Webb Ltd", waiting: 1, flagged: 0, link: pageLink(BASE, "review-queue") } });
    expect(one.subject).toBe("Hartley Webb Ltd: 1 invoice waiting for approval");
    expect(one.text).toContain("1 invoice is waiting for approval in Hartley Webb Ltd.\nNone of them is flagged.");
    const many = renderEmail({ template: "approval_digest", data: { orgName: "Hartley Webb Ltd", waiting: 12, flagged: 3, link: pageLink(BASE, "review-queue") } });
    expect(many.subject).toBe("Hartley Webb Ltd: 12 invoices waiting for approval");
    expect(many.text).toContain("3 of them are flagged");
    expect(() => renderEmail({ template: "approval_digest", data: { orgName: "X", waiting: 1.5, flagged: 0, link: pageLink(BASE, "review-queue") } })).toThrow(EmailContentError);
  });
  it("Xero reconnect and bank change: the organisation and supplier names only", () => {
    expect(renderEmail({ template: "xero_reconnect", data: { orgName: "Hartley Webb Ltd", link: pageLink(BASE, "connections/xero") } }).subject).toBe("Hartley Webb Ltd: reconnect Xero to keep posting invoices");
    const bank = renderEmail({ template: "xero_bank_change", data: { orgName: "Hartley Webb Ltd", supplier: "Brightwell\r\nBcc: x@y.test", link: pageLink(BASE, "suppliers") } });
    expect(bank.subject).toBe("Hartley Webb Ltd: bank details changed in Xero for Brightwell Bcc: x@y.test");
    expect(bank.subject).not.toMatch(/[\r\n]/);
    expect(bank.text).toContain("using contact details you already hold");
  });
  it.each([
    ["invoice_assigned", { ...facts, gross: 1234.56 }],
    ["posting_failed", { ...facts, xeroMessage: "Account code archived" }],
    ["approval_digest", { orgName: "X", waiting: 1, flagged: 0, link: `${BASE}/review-queue`, total: "£9,999" }],
    ["xero_reconnect", { orgName: "X", link: `${BASE}/connections/xero`, token: "abc" }],
    ["xero_bank_change", { orgName: "X", supplier: "Y", link: `${BASE}/suppliers`, sortCode: "99-01-23" }],
  ])("%s refuses any extra field (amounts, bank details, Xero's text)", (template, data) => {
    expect(() => renderEmail({ template, data } as never)).toThrow(EmailContentError);
  });
});

describe("fixed page links", () => {
  it("only the queue, suppliers and the Xero connection page, with nothing after them", () => {
    expect(pageLink(BASE, "review-queue")).toBe(`${BASE}/review-queue`);
    expect(() => pageLink(BASE, "settings/errors" as never)).toThrow(EmailConfigError);
    expect(isOpenOnlyLink(`${BASE}/suppliers`, BASE)).toBe(true);
    expect(isOpenOnlyLink(`${BASE}/connections/xero`, BASE)).toBe(true);
    expect(isOpenOnlyLink(`${BASE}/suppliers?x=1`, BASE)).toBe(false);
    expect(isOpenOnlyLink(`${BASE}/settings/notifications`, BASE)).toBe(false);
    expect(isOpenOnlyLink(`https://evil.example/suppliers`, BASE)).toBe(false);
  });
});

describe("the Postmark transport", () => {
  type Call = { url: string; init: RequestInit };
  const fake = (status: number, body: unknown, calls: Call[] = []) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
  const msg = { to: "anna@client.example.org", subject: "Assigned to you: invoice 1", text: "Body", tag: "invoice_assigned" };

  it("sends plain text on the transactional stream with tracking off, the token only in its header", async () => {
    const calls: Call[] = [];
    const out = await deliverViaPostmark(CFG, msg, fake(200, { ErrorCode: 0, MessageID: "pm-1", Message: "OK" }, calls));
    expect(out).toEqual({ kind: "sent", messageId: "pm-1" });
    expect(calls[0].url).toBe(POSTMARK_API);
    expect((calls[0].init.headers as Record<string, string>)["X-Postmark-Server-Token"]).toBe(TOKEN);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toEqual({ From: CFG.from, To: msg.to, Subject: msg.subject, TextBody: "Body", MessageStream: "outbound", Tag: "invoice_assigned", TrackOpens: false, TrackLinks: "None" });
    expect(String(calls[0].init.body)).not.toContain(TOKEN);
  });
  it.each([
    [422, 406, "failed", "stopped sending to this address"],
    [422, 300, "failed", "not valid"],
    [422, 412, "failed", "waiting for approval"],
    [422, 400, "failed", "POSTMARK_FROM_ADDRESS"],
    [401, 10, "failed", "POSTMARK_SERVER_TOKEN"],
    [422, 999, "failed", "Postmark error 999"],
    [500, null, "retry", "HTTP 500"],
    [429, null, "retry", "HTTP 429"],
  ])("HTTP %s, Postmark error %s: %s", async (status, code, kind, words) => {
    const out = await deliverViaPostmark(CFG, msg, fake(status, { ErrorCode: code, Message: "Postmark's own words, never kept" }));
    expect(out.kind).toBe(kind);
    const reason = (out as { reason: string }).reason;
    expect(reason).toContain(words);
    expect(reason).not.toContain("never kept");
    expect(reason).not.toContain(TOKEN);
  });
  it("a network failure is retried", async () => {
    const boom = (async () => {
      throw new Error(`socket closed with ${TOKEN}`);
    }) as typeof fetch;
    expect(await deliverViaPostmark(CFG, msg, boom)).toEqual({ kind: "retry", reason: "Could not reach Postmark." });
  });
  it("reads its settings from the environment, refusing malformed ones", () => {
    expect(postmarkConfigFromEnv({ POSTMARK_SERVER_TOKEN: TOKEN, POSTMARK_FROM_ADDRESS: "notifications@clearpost.example" })).toEqual({ token: TOKEN, from: "Clearpost <notifications@clearpost.example>", stream: "outbound" });
    expect(postmarkConfigFromEnv({ POSTMARK_SERVER_TOKEN: "short", POSTMARK_FROM_ADDRESS: "n@x.example" })).toBeNull();
    expect(postmarkConfigFromEnv({ POSTMARK_SERVER_TOKEN: TOKEN, POSTMARK_FROM_ADDRESS: "Clearpost <n@x.example>" })).toBeNull();
  });
  it("never sends to reserved test addresses", () => {
    for (const a of ["staging.approver@example.com", "x@other-co.example.test", "y@foo.invalid", "z@example", "w@sub.example.org"]) expect(isReservedAddress(a)).toBe(true);
    for (const a of ["sam@getclearpost.com", "anna@clearpost.co.uk", "b@examples.com", "c@testing.co.uk"]) expect(isReservedAddress(a)).toBe(false);
  });
  it("the setup script asks for the sender and the token; only the token is hidden and secret", () => {
    expect(EMAIL_PROMPTED.map((p) => [p.name, p.hidden])).toEqual([["POSTMARK_FROM_ADDRESS", false], ["POSTMARK_SERVER_TOKEN", true], ["OPERATOR_ALERT_EMAIL", false]]);
    expect(specsFor({ EMAIL_TRANSPORT: "postmark", POSTMARK_FROM_ADDRESS: "a", POSTMARK_SERVER_TOKEN: "b" })).toEqual([
      { name: "EMAIL_TRANSPORT", sensitive: false },
      { name: "POSTMARK_FROM_ADDRESS", sensitive: false },
      { name: "POSTMARK_SERVER_TOKEN", sensitive: true },
    ]);
  });
});

describe("team invitations and password reset emails", () => {
  const TOKEN = "ab".repeat(28);
  it("the staff invitation names the organisation and role in fixed words, with the one-time link", async () => {
    const { invitationLink } = await import("@/lib/email/links");
    const link = invitationLink(BASE, TOKEN);
    const r = renderEmail({ template: "staff_invitation", data: { orgName: "Hartley Webb Ltd", role: "approver", link } });
    expect(r.subject).toBe("You have been invited to Hartley Webb Ltd on Clearpost");
    expect(r.text).toContain("as an approver, to review and approve supplier invoices");
    expect(() => renderEmail({ template: "staff_invitation", data: { orgName: "X", role: "owner", link } as never })).toThrow(EmailContentError);
    expect(() => renderEmail({ template: "staff_invitation", data: { orgName: "X", role: "viewer", link, note: "hi" } as never })).toThrow(EmailContentError);
  });
  it("the password reset carries only its link, and says two-step verification still applies", async () => {
    const { invitationLink, isInvitationLink } = await import("@/lib/email/links");
    const link = invitationLink(BASE, TOKEN, "recovery");
    expect(link).toBe(`${BASE}/auth/accept?token_hash=${TOKEN}&type=recovery`);
    expect(isInvitationLink(link, BASE)).toBe(true);
    expect(isInvitationLink(`${BASE}/auth/accept?token_hash=${TOKEN}&type=signup`, BASE)).toBe(false);
    const r = renderEmail({ template: "password_reset", data: { link } });
    expect(r.subject).toBe("Reset your Clearpost password");
    expect(r.text).toContain("You will still need your authenticator app to sign in.");
  });
});
