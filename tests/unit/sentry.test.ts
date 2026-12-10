import type { ErrorEvent } from "@sentry/node";
import { describe, expect, it } from "vitest";
import { redactText, scrubEvent, sentryDsnFrom, sentryOptions } from "@/lib/observability/sentry";

const EU = "https://abc123@o1.ingest.de.sentry.io/4500000000000001";

describe("Sentry DSN", () => {
  it("accepts only an https EU-region DSN", () => {
    expect(sentryDsnFrom({ SENTRY_DSN: EU }).dsn).toBe(EU);
    expect(sentryDsnFrom({}).dsn).toBeNull();
    expect(sentryDsnFrom({ SENTRY_DSN: "  " }).dsn).toBeNull();
    expect(sentryDsnFrom({ SENTRY_DSN: "https://abc@o1.ingest.us.sentry.io/1" })).toMatchObject({ dsn: null, reason: expect.stringContaining("EU") });
    expect(sentryDsnFrom({ SENTRY_DSN: "https://abc@o1.ingest.sentry.io/1" }).dsn).toBeNull();
    expect(sentryDsnFrom({ SENTRY_DSN: "https://abc@evil.de.sentry.io.example.com/1" }).dsn).toBeNull();
    expect(sentryDsnFrom({ SENTRY_DSN: "http://abc@o1.ingest.de.sentry.io/1" }).dsn).toBeNull();
    expect(sentryDsnFrom({ SENTRY_DSN: "not a url" }).dsn).toBeNull();
  });
});

describe("Sentry options", () => {
  const o = sentryOptions(EU, { NODE_ENV: "production" });
  it("has no tracing, no breadcrumbs, and every data collection switch off", () => {
    expect(o.tracesSampleRate).toBeUndefined();
    expect(o.tracesSampler).toBeUndefined();
    expect(o.maxBreadcrumbs).toBe(0);
    expect(o.beforeBreadcrumb()).toBeNull();
    expect(o.beforeSendTransaction()).toBeNull();
    expect(o.includeLocalVariables).toBe(false);
    expect(o.dataCollection).toMatchObject({ userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, databaseQueryData: false, queues: false, stackFrameVariables: false, frameContextLines: 0 });
    expect(o.dataCollection.genAI).toEqual({ inputs: false, outputs: false });
  });
});

describe("scrubEvent", () => {
  const leaky = (): ErrorEvent => ({
    type: undefined,
    event_id: "e1",
    timestamp: 1,
    level: "error",
    platform: "node",
    environment: "production",
    server_name: "host-1",
    message: "Invoice from Brightwell, sort code 12-34-56 account 12345678",
    transaction: "/invoices/abc?token=secret",
    request: { url: "https://app/x?token=abc", headers: { authorization: "Bearer eyJabc.def.ghi", cookie: "sb=1" }, data: "{\"bank\":\"12345678\"}" },
    user: { id: "u1", email: "ap@hartley.example", ip_address: "1.2.3.4" },
    extra: { invoiceText: "Total £1,234.00 to GB29NWBK60161331926819" },
    contexts: { trace: { trace_id: "t", span_id: "s" }, os: { name: "x" } },
    breadcrumbs: [{ message: "fetch https://api.xero.com/?code=abc" }],
    tags: { runtime: "node", tenant: "hartley", routerKind: "App Router" },
    exception: {
      values: [
        {
          type: "Error",
          value: "Supplier bank account 12345678 sort code 12-34-56 for ap@hartley.example",
          mechanism: { type: "onerror", handled: false, data: { body: "x" } },
          stacktrace: {
            frames: [
              { filename: "/app/.next/server/x.js", abs_path: "/home/deploy/app/.next/server/x.js", function: "post", lineno: 10, colno: 2, in_app: true, context_line: "const iban = 'GB29NWBK60161331926819'", pre_context: ["a"], post_context: ["b"], vars: { token: "eyJabc.def.ghi" } },
            ],
          },
        },
        { type: "PersistenceError", value: "Could not save the invoice (database code 23505)." },
      ],
    },
  });

  it("keeps only the error type, our own safe messages, and stack locations", () => {
    const out = scrubEvent(leaky())!;
    expect(out).toEqual({
      type: undefined,
      event_id: "e1",
      timestamp: 1,
      level: "error",
      platform: "node",
      environment: "production",
      tags: { runtime: "node", routerKind: "App Router" },
      exception: {
        values: [
          {
            type: "Error",
            value: "[message removed]",
            mechanism: { type: "onerror", handled: false },
            stacktrace: { frames: [{ filename: "/app/.next/server/x.js", function: "post", lineno: 10, colno: 2, in_app: true }] },
          },
          { type: "PersistenceError", value: "Could not save the invoice (database code 23505)." },
        ],
      },
    });
  });

  it("leaves nothing sensitive anywhere in the serialised event", () => {
    const text = JSON.stringify(scrubEvent(leaky()));
    for (const s of ["12345678", "12-34-56", "GB29", "hartley", "eyJ", "Bearer", "token=", "cookie", "Brightwell", "1.2.3.4", "host-1", "£", "trace_id", "xero"]) {
      expect(text, s).not.toContain(s);
    }
  });

  it("drops events with no exception, and non-error events", () => {
    expect(scrubEvent({ type: undefined, message: "card 4111111111111111" })).toBeNull();
    expect(scrubEvent({ ...leaky(), type: "transaction" } as unknown as ErrorEvent)).toBeNull();
  });

  it("redacts even our own messages if they ever carried something", () => {
    const e = leaky();
    e.exception!.values = [{ type: "PersistenceError", value: "Could not save ap@x.example 12345678 eyJa.b.c ?token=1 GB29 NWBK 6016 1331 9268 19" }];
    expect(scrubEvent(e)!.exception!.values![0].value).toBe("Could not save [email] [number] [token] ?[query] [iban]");
  });
});

describe("redactText", () => {
  it("removes emails, tokens, numbers, sort codes, IBANs, keys and queries", () => {
    expect(redactText("sort 12 34 56")).toBe("sort [sort code]");
    expect(redactText("key apikey_abcdefghijklmnopqrstuvwx1")).toBe("key [key]");
    expect(redactText("plain words stay")).toBe("plain words stay");
  });
});
