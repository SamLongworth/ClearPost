// What actually leaves the server: the real SDK, configured exactly as in production, with a transport that
// records the envelope instead of sending it.
import * as Sentry from "@sentry/node";
import { afterAll, describe, expect, it } from "vitest";
import { sentryOptions } from "@/lib/observability/sentry";

const sent: string[] = [];

describe("Sentry envelope", () => {
  afterAll(async () => {
    await Sentry.close();
  });

  it("carries the error type and stack locations only", async () => {
    Sentry.init({
      ...sentryOptions("https://abc123@o1.ingest.de.sentry.io/4500000000000001", { NODE_ENV: "test" }),
      defaultIntegrations: false,
      integrations: [Sentry.linkedErrorsIntegration(), Sentry.dedupeIntegration()],
      transport: (options) =>
        Sentry.createTransport(options, async (req) => {
          sent.push(typeof req.body === "string" ? req.body : new TextDecoder().decode(req.body));
          return { statusCode: 200 };
        }),
    });
    Sentry.setUser({ id: "u1", email: "ap@hartley.example" });
    Sentry.setExtra("invoice", "Brightwell Packaging, account 12345678, sort code 12-34-56");
    Sentry.addBreadcrumb({ message: "GET https://api.xero.com/?code=secretcode" });
    const iban = "GB29NWBK60161331926819";
    const err = new Error(`Could not pay ${iban} for ap@hartley.example`);
    err.cause = new Error("token eyJhbGciOi.payload.signature");
    Sentry.captureException(err);
    await Sentry.flush(2000);

    expect(sent.length).toBe(1);
    const text = sent[0];
    expect(text).toContain('"type":"Error"');
    expect(text).toContain("[message removed]");
    for (const s of ["GB29", "12345678", "12-34-56", "hartley", "Brightwell", "eyJ", "secretcode", "xero", "context_line", "\"vars\"", "\"user\"", "\"extra\"", "breadcrumbs", "\"request\""]) {
      expect(text, s).not.toContain(s);
    }
  });
});
