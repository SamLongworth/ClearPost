// Security review, finding 9: text read off a document (supplier name, invoice number) can never put a usable
// link or address into an email from Clearpost.
import { describe, expect, it } from "vitest";
import { documentText, renderEmail } from "@/lib/email/templates";

describe("documentText", () => {
  it.each([
    ["Urgent: confirm your bank details at evil.example/x", "Urgent: confirm your bank details at [link removed]"],
    ["https://evil.example/login", "(x)"],
    ["Pay at hxxp now http://evil.example", "Pay at hxxp now [link removed]"],
    ["www.evil.com", "(x)"],
    ["pay@evil.top today", "[link removed] today"],
    ["Acme acme.co.uk", "Acme [link removed]"],
    ["x.co/abc", "(x)"],
  ])("removes links: %s", (input, out) => expect(documentText(input, "(x)")).toBe(out));

  it.each(["Acme Supplies Ltd", "J.Smith Plumbing", "Smith & Co. Ltd", "A.B. Holdings Ltd", "INV-2024.001", "Fenbrook Test Supplies Ltd", "O'Neill & Sons"])(
    "leaves ordinary names and numbers alone: %s",
    (input) => expect(documentText(input, "(x)")).toBe(input),
  );

  it("is one line and at most 60 characters", () => {
    const v = documentText("Line one\nLine two " + "x".repeat(100), "(x)");
    expect(v).not.toMatch(/\n/);
    expect(v.length).toBeLessThanOrEqual(60);
    expect(v.endsWith("…")).toBe(true);
  });
  it("falls back when nothing is left", () => expect(documentText(null, "(supplier not read)")).toBe("(supplier not read)"));
});

describe("invoice emails", () => {
  it("never carry a link from the document, in the subject or the body; the only link is Clearpost's", () => {
    const link = "https://clearpost.example.test/portal/00000000-0000-4000-8000-000000000001";
    const e = renderEmail({ template: "approval_requested", data: { invoiceNumber: "INV-1 see evil.example/pay", supplier: "Acme, verify at https://evil.example", link } });
    expect(`${e.subject}\n${e.text}`).not.toMatch(/evil/);
    expect(e.text.match(/https?:\/\/\S+/g)).toEqual([link]);
  });
});
