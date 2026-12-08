import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { inboundDomain, intakeAddress, routeEmail, tokenFromLocalPart } from "../../lib/inbound/address";
import { gmailForwardingCode, senderChecksFailed } from "../../lib/inbound/gmail";
import { DEFAULT_INBOUND_LIMITS, emailMessageHash, handleInboundEmail, invoiceIdFor, safeName } from "../../lib/inbound/handler";
import type { InboundDeps, MessageOutcome } from "../../lib/inbound/handler";

const TOKEN = "0123456789abcdef0123456789abcdef";
const OTHER = "fedcba9876543210fedcba9876543210";
const DOMAIN = "inbound.clearpost.example.test";
const CREDS = { user: "postmark", password: "test-only-password-0123456789" };
const sample = readFileSync(join(process.cwd(), "tests", "fixtures", "postmark", "inbound-invoice.json"), "utf8");
const payload = (over: Record<string, unknown> = {}, token = TOKEN, messageId = "msg-1") => ({ ...JSON.parse(sample.replaceAll("{{TOKEN}}", token).replaceAll("{{MESSAGE_ID}}", messageId)), ...over });
const base = JSON.parse(sample);
const PDF = base.Attachments[0];
const LOGO = base.Attachments[1];
/** The fixture's PDF with one byte appended after %%EOF: still a valid PDF, but a different file. */
const otherPdf = (n: number) => ({ ...PDF, Name: `other-${n}.pdf`, Content: Buffer.concat([Buffer.from(PDF.Content, "base64"), Buffer.from(`\n%${n}\n`)]).toString("base64") });

/** In-memory dependencies that behave like the database: unique claims, a state per message. */
function fakeDeps(over: Partial<InboundDeps> = {}, startAt = new Date("2026-12-08T10:00:00Z")) {
  const state = {
    messages: [] as { id: string; tenantId: string; pmId: string; hash: string | null; from: string | null; status: string; outcome?: MessageOutcome; at: Date }[],
    hashes: new Map<string, string>(), // tenant:sha -> invoiceId
    stored: [] as { tenantId: string; invoiceId: string; mime: string; fileName: string }[],
    codes: [] as { tenantId: string; code: string; forAddress: string | null }[],
    events: [] as { tenantId: string; type: string; summary: string }[],
    queued: [] as string[],
    unrouted: [] as string[],
    everything: [] as unknown[],
  };
  let clock = startAt;
  const deps: InboundDeps = {
    credentials: CREDS,
    domain: DOMAIN,
    now: () => clock,
    tenantByToken: async (t) => (t === TOKEN ? { id: "tenant-1" } : t === OTHER ? { id: "tenant-2" } : null),
    claimMessage: async (m) => {
      state.everything.push(m);
      const found = state.messages.find((x) => x.tenantId === m.tenantId && x.pmId === m.providerMessageId);
      if (found) return { id: found.id, state: found.status === "receiving" ? "resume" : "done" };
      const id = `row-${state.messages.length + 1}`;
      state.messages.push({ id, tenantId: m.tenantId, pmId: m.providerMessageId, hash: m.emailMessageHash, from: m.fromAddress, status: "receiving", at: clock });
      return { id, state: "new" };
    },
    sameEmailSeen: async (tenantId, hash, selfId) => state.messages.some((x) => x.tenantId === tenantId && x.hash === hash && x.id !== selfId && x.status !== "rate_limited"),
    countRecent: async (tenantId, since, selfId) => state.messages.filter((x) => x.tenantId === tenantId && x.id !== selfId && x.at >= new Date(since)).length,
    claimAttachment: async (a) => {
      const key = `${a.tenantId}:${a.sha256}`;
      const existing = state.hashes.get(key);
      if (!existing) {
        state.hashes.set(key, a.invoiceId);
        return { duplicateOf: null };
      }
      return { duplicateOf: existing === a.invoiceId ? null : existing };
    },
    storeInvoice: async (input) => {
      state.everything.push({ ...input, bytes: `<${input.bytes.length} bytes>` });
      if (!state.stored.some((s) => s.invoiceId === input.invoiceId)) state.stored.push({ tenantId: input.tenantId, invoiceId: input.invoiceId, mime: input.mime, fileName: input.fileName });
    },
    saveForwardingCode: async (c) => {
      state.codes.push({ tenantId: c.tenantId, code: c.code, forAddress: c.forAddress });
    },
    finishMessage: async (id, tenantId, outcome) => {
      state.everything.push(outcome);
      const m = state.messages.find((x) => x.id === id && x.tenantId === tenantId)!;
      if (m.status !== "receiving") return false;
      m.status = outcome.status;
      m.outcome = outcome;
      return true;
    },
    logEvent: async (tenantId, type, detail) => {
      state.everything.push(detail);
      state.events.push({ tenantId, type, summary: detail.summary });
    },
    queueIntake: async (_t, ids) => {
      state.queued.push(...ids);
    },
    logUnrouted: (r) => {
      state.unrouted.push(r);
    },
    ...over,
  };
  return { deps, state, tick: (ms: number) => (clock = new Date(clock.getTime() + ms)) };
}

const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString("base64")}`;
const post = (body: unknown, auth: string | null = basic(CREDS.user, CREDS.password)) =>
  new Request("https://clearpost.example.test/api/intake/postmark", {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const withHeader = (name: string, value: string) => [...base.Headers, { Name: name, Value: value }];

describe("inbound email: who may post", () => {
  it("refuses missing or wrong credentials with 403, storing nothing", async () => {
    const { deps, state } = fakeDeps();
    for (const auth of [null, basic("postmark", "wrong"), basic("other", CREDS.password), basic("postmark", `${CREDS.password}x`), "Bearer abc", "Basic !!!"]) {
      expect((await handleInboundEmail(post(payload(), auth), deps)).status).toBe(403);
    }
    expect(state.messages).toHaveLength(0);
    expect(state.events).toHaveLength(0);
  });
  it("accepts nothing until the credentials and the inbound domain are configured", async () => {
    expect((await handleInboundEmail(post(payload()), fakeDeps({ credentials: null }).deps)).status).toBe(503);
    expect((await handleInboundEmail(post(payload()), fakeDeps({ domain: null }).deps)).status).toBe(503);
  });
  it("compares the secret in constant time (hashed to equal length first, so length is not revealed)", () => {
    const src = readFileSync(join(process.cwd(), "lib", "inbound", "handler.ts"), "utf8");
    expect(src).toMatch(/timingSafeEqual\(digest\(given\), digest\(`\$\{creds\.user\}:\$\{creds\.password\}`\)\)/);
  });
  it("rejects anything but a JSON object with a message id, and only POST", async () => {
    const { deps } = fakeDeps();
    expect((await handleInboundEmail(post("not json"), deps)).status).toBe(400);
    expect((await handleInboundEmail(post([1, 2]), deps)).status).toBe(400);
    expect((await handleInboundEmail(post(payload({ MessageID: "" })), deps)).status).toBe(400);
    expect((await handleInboundEmail(new Request("https://x.test/", { method: "GET" }), deps)).status).toBe(405);
  });
});

describe("inbound email: which client", () => {
  it("answers 200 and stores nothing for an unknown address, exactly as for a real one, so addresses cannot be probed", async () => {
    const { deps, state } = fakeDeps();
    const unknown = await handleInboundEmail(post(payload({}, "ffffffffffffffffffffffffffffffff")), deps);
    const known = await handleInboundEmail(post(payload({}, TOKEN, "msg-known")), deps);
    expect([unknown.status, await unknown.text()]).toEqual([known.status, await known.text()]);
    expect(state.messages.map((m) => m.tenantId)).toEqual(["tenant-1"]);
    expect(state.unrouted).toEqual(["no client has this address"]);
  });
  it("ignores addresses at other domains, even with a valid token", async () => {
    const { deps, state } = fakeDeps();
    const p = payload({ OriginalRecipient: `invoices-${TOKEN}@evil.example.test`, To: `invoices-${TOKEN}@evil.example.test`, ToFull: [], MailboxHash: "" });
    expect((await handleInboundEmail(post(p), deps)).status).toBe(200);
    expect(state.messages).toHaveLength(0);
  });
  it("delivers an email addressed to two clients to neither (no write ever goes to the wrong organisation)", async () => {
    const { deps, state } = fakeDeps();
    const p = payload({ OriginalRecipient: "", MailboxHash: "", To: `invoices-${TOKEN}@${DOMAIN}, invoices-${OTHER}@${DOMAIN}`, ToFull: [] });
    expect((await handleInboundEmail(post(p), deps)).status).toBe(200);
    expect(state.messages).toHaveLength(0);
    expect(state.unrouted).toEqual(["addressed to more than one client"]);
  });
  it("uses the envelope recipient when there is one (a forwarded email's To header names the client's own mailbox)", () => {
    expect(routeEmail({ OriginalRecipient: `invoices-${OTHER}@${DOMAIN}`, To: "accounts@client.example.test" }, DOMAIN)).toEqual({ ok: true, token: OTHER });
    expect(routeEmail({ OriginalRecipient: `invoices-${OTHER}@${DOMAIN}`, To: `invoices-${TOKEN}@${DOMAIN}` }, DOMAIN)).toEqual({ ok: true, token: OTHER });
    expect(routeEmail({ MailboxHash: TOKEN.toUpperCase() }, DOMAIN)).toEqual({ ok: true, token: TOKEN });
    expect(routeEmail({ To: "someone@example.test" }, DOMAIN)).toEqual({ ok: false, reason: "no_address" });
  });
  it("formats and reads addresses: invoices-<token>, invoices+<token> and the bare token", () => {
    expect(intakeAddress(TOKEN, DOMAIN)).toBe(`invoices-${TOKEN}@${DOMAIN}`);
    expect(tokenFromLocalPart(`invoices-${TOKEN}`)).toBe(TOKEN);
    expect(tokenFromLocalPart(`INVOICES+${TOKEN.toUpperCase()}`)).toBe(TOKEN);
    expect(tokenFromLocalPart(TOKEN)).toBe(TOKEN);
    expect(tokenFromLocalPart(`invoices-${TOKEN}x`)).toBeNull();
    expect(tokenFromLocalPart("invoices-short")).toBeNull();
    expect(inboundDomain(" In-Staging.GetClearpost.co.uk ")).toBe("in-staging.getclearpost.co.uk");
    expect(inboundDomain("https://x.test/")).toBeNull();
    expect(inboundDomain("")).toBeNull();
  });
});

describe("inbound email: what is kept", () => {
  it("stores the PDF as a pending invoice, skips the logo, records the outcome, logs received and accepted, queues intake", async () => {
    const { deps, state } = fakeDeps();
    expect((await handleInboundEmail(post(payload()), deps)).status).toBe(200);
    const id = invoiceIdFor("tenant-1", "msg-1", 0);
    expect(state.stored).toEqual([{ tenantId: "tenant-1", invoiceId: id, mime: "application/pdf", fileName: "BP-INBOUND-1.pdf" }]);
    expect(state.queued).toEqual([id]);
    expect(state.messages[0]).toMatchObject({ from: "accounts@brightwell.example.test", status: "processed", outcome: { attachmentCount: 2, acceptedCount: 1, reason: null } });
    expect(state.events.map((e) => e.type)).toEqual(["email.received", "email.accepted"]);
    expect(state.events.every((e) => e.tenantId === "tenant-1")).toBe(true);
  });
  it("never passes the subject line, the body or the headers to anything that stores or logs", async () => {
    const { deps, state } = fakeDeps();
    await handleInboundEmail(post(payload({ Headers: withHeader("Message-ID", "<secret-message-id@mail.example.test>") })), deps);
    const seen = JSON.stringify(state.everything);
    for (const s of ["confidential subject", "Body text", "secret-message-id", "Received-SPF"]) expect(seen).not.toContain(s);
  });
  it("cleans file names before using them", () => {
    expect(safeName("../../etc/passwd<script>.pdf")).toBe(".._.._etc_passwd_script_.pdf");
    expect(safeName(undefined)).toBe("attachment");
    expect(safeName("x".repeat(500))).toHaveLength(120);
  });
});

describe("inbound email: duplicates", () => {
  it("is idempotent: the same payload delivered twice (a Postmark retry) creates one invoice and one record, and logs the repeat", async () => {
    const { deps, state } = fakeDeps();
    expect((await handleInboundEmail(post(payload()), deps)).status).toBe(200);
    expect((await handleInboundEmail(post(payload()), deps)).status).toBe(200);
    expect(state.stored).toHaveLength(1);
    expect(state.messages).toHaveLength(1);
    expect(state.queued).toHaveLength(1);
    expect(state.events.map((e) => e.type)).toEqual(["email.received", "email.accepted", "email.duplicate"]);
    expect(invoiceIdFor("t", "m", 0)).toBe(invoiceIdFor("t", "m", 0));
    expect(invoiceIdFor("t", "m", 0)).not.toBe(invoiceIdFor("t", "m", 1));
    expect(invoiceIdFor("t", "m", 0)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("resumes an unfinished delivery (the first attempt crashed) without duplicating anything", async () => {
    let fail = true;
    const { deps, state } = fakeDeps();
    const crashing = { ...deps, queueIntake: async (t: string, ids: string[]) => { if (fail) throw new Error("database went away"); return deps.queueIntake(t, ids); } };
    await expect(handleInboundEmail(post(payload()), crashing)).rejects.toThrow("database went away"); // 500: Postmark retries
    fail = false;
    expect((await handleInboundEmail(post(payload()), crashing)).status).toBe(200);
    expect(state.stored).toHaveLength(1);
    expect(state.queued).toHaveLength(1);
    expect(state.events.filter((e) => e.type === "email.received")).toHaveLength(1);
  });
  it("drops the same email arriving again under a new delivery (same Message-ID header): forwarded twice, or by two mailboxes", async () => {
    const { deps, state } = fakeDeps();
    const headers = withHeader("Message-ID", "<abc@supplier.example.test>");
    await handleInboundEmail(post(payload({ Headers: headers }, TOKEN, "pm-1")), deps);
    await handleInboundEmail(post(payload({ Headers: headers }, TOKEN, "pm-2")), deps);
    expect(state.stored).toHaveLength(1);
    expect(state.messages.map((m) => m.status)).toEqual(["processed", "duplicate"]);
    expect(state.events.at(-1)).toMatchObject({ type: "email.duplicate", summary: expect.stringMatching(/already received/) });
  });
  it("drops a file already received in another email (by its hash), and says which", async () => {
    const { deps, state } = fakeDeps();
    await handleInboundEmail(post(payload({}, TOKEN, "pm-1")), deps);
    await handleInboundEmail(post(payload({ Attachments: [PDF, otherPdf(1)] }, TOKEN, "pm-2")), deps);
    expect(state.stored.map((s) => s.fileName)).toEqual(["BP-INBOUND-1.pdf", "other-1.pdf"]);
    expect(state.messages[1].outcome?.reason).toMatch(/already received earlier, not added again: BP-INBOUND-1\.pdf/);
    await handleInboundEmail(post(payload({}, TOKEN, "pm-3")), deps);
    expect(state.messages[2]).toMatchObject({ status: "duplicate" });
    expect(state.stored).toHaveLength(2);
  });
  it("hashes the Message-ID header (case-insensitive), and only that header", () => {
    expect(emailMessageHash([{ Name: "message-id", Value: " <A@B> " }])).toBe(createHash("sha256").update("<a@b>").digest("hex"));
    expect(emailMessageHash([{ Name: "X-Message-ID", Value: "<a@b>" }])).toBeNull();
    expect(emailMessageHash(undefined)).toBeNull();
  });
});

describe("inbound email: limits (dropped and logged with the reason, never queued)", () => {
  it("an attachment over 10 MB is dropped with its reason; nothing is queued", async () => {
    const { deps, state } = fakeDeps({ limits: { ...DEFAULT_INBOUND_LIMITS, maxFileBytes: 1000 } });
    await handleInboundEmail(post(payload()), deps);
    expect(state.messages[0]).toMatchObject({ status: "too_large", outcome: { acceptedCount: 0 } });
    expect(state.messages[0].outcome?.reason).toMatch(/BP-INBOUND-1\.pdf: over .*upload them in Clearpost instead/);
    expect(state.queued).toEqual([]);
    expect(state.events.at(-1)?.type).toBe("email.dropped");
  });
  it("more than 10 invoice files in one email: the whole email is dropped, nothing stored", async () => {
    const { deps, state } = fakeDeps();
    const files = Array.from({ length: 11 }, (_, i) => otherPdf(i));
    await handleInboundEmail(post(payload({ Attachments: files })), deps);
    expect(state.messages[0]).toMatchObject({ status: "too_many_attachments" });
    expect(state.messages[0].outcome?.reason).toMatch(/11 invoice files\. The limit is 10/);
    expect(state.stored).toEqual([]);
    expect(state.queued).toEqual([]);
  });
  it("10 invoice files plus signature logos is fine (logos do not count)", async () => {
    const { deps, state } = fakeDeps();
    await handleInboundEmail(post(payload({ Attachments: [...Array.from({ length: 10 }, (_, i) => otherPdf(i)), LOGO, LOGO, LOGO] })), deps);
    expect(state.stored).toHaveLength(10);
  });
  it("more than 50 attachments of any kind: dropped unread", async () => {
    const { deps, state } = fakeDeps();
    await handleInboundEmail(post(payload({ Attachments: Array.from({ length: 51 }, () => LOGO) })), deps);
    expect(state.messages[0]).toMatchObject({ status: "too_many_attachments" });
  });
  it("more than the hourly number of emails per address: later ones are dropped; the next hour is fine", async () => {
    const { deps, state, tick } = fakeDeps({ limits: { ...DEFAULT_INBOUND_LIMITS, perAddressPerHour: 2 } });
    for (let i = 0; i < 3; i++) await handleInboundEmail(post(payload({ Attachments: [otherPdf(i)] }, TOKEN, `pm-${i}`)), deps);
    expect(state.messages.map((m) => m.status)).toEqual(["processed", "processed", "rate_limited"]);
    expect(state.messages[2].outcome?.reason).toMatch(/More than 2 emails arrived at this address in the last hour/);
    expect(state.stored).toHaveLength(2);
    tick(3_600_001);
    await handleInboundEmail(post(payload({ Attachments: [otherPdf(9)] }, TOKEN, "pm-later")), deps);
    expect(state.messages.at(-1)?.status).toBe("processed");
  });
  it("another client's traffic does not count against this address", async () => {
    const { deps, state } = fakeDeps({ limits: { ...DEFAULT_INBOUND_LIMITS, perAddressPerHour: 1 } });
    await handleInboundEmail(post(payload({}, OTHER, "pm-a")), deps);
    await handleInboundEmail(post(payload({}, TOKEN, "pm-b")), deps);
    expect(state.messages.map((m) => [m.tenantId, m.status])).toEqual([["tenant-2", "processed"], ["tenant-1", "processed"]]);
  });
  it("only PDF, PNG and JPEG are read; other files are named in the reason; an email with none is dropped", async () => {
    const { deps, state } = fakeDeps();
    const docx = { Name: "invoice.docx", Content: Buffer.from("PK\u0003\u0004 not a pdf").toString("base64"), ContentLength: 20 };
    const fakePdf = { Name: "invoice.pdf", Content: Buffer.from("<html>pretending to be a pdf</html>").toString("base64"), ContentLength: 36 };
    await handleInboundEmail(post(payload({ Attachments: [docx, fakePdf, LOGO] })), deps);
    expect(state.messages[0]).toMatchObject({ status: "ignored" });
    expect(state.messages[0].outcome?.reason).toMatch(/invoice\.docx: The file is not a PDF, PNG or JPEG.*invoice\.pdf: The file is not a PDF, PNG or JPEG/);
    expect(state.stored).toEqual([]);
    await handleInboundEmail(post(payload({ Attachments: [] }, TOKEN, "pm-empty")), deps);
    expect(state.messages[1].outcome?.reason).toBe("The email had no attachments.");
  });
});

describe("inbound email: Gmail forwarding confirmation", () => {
  const gmail = (over: Record<string, unknown> = {}) =>
    payload({
      From: "Gmail Team <forwarding-noreply@google.com>",
      FromFull: { Email: "forwarding-noreply@google.com", Name: "Gmail Team" },
      Subject: "(#169283746) Gmail Forwarding Confirmation - Receive Mail from jane.doe@client.example.test",
      TextBody: "jane.doe@client.example.test has requested to automatically forward mail... Confirmation code: 169283746",
      Attachments: [],
      ...over,
    });
  it("keeps the code (digits only) and the requesting address for the tenant's admins, and logs it", async () => {
    const { deps, state } = fakeDeps();
    expect((await handleInboundEmail(post(gmail()), deps)).status).toBe(200);
    expect(state.codes).toEqual([{ tenantId: "tenant-1", code: "169283746", forAddress: "jane.doe@client.example.test" }]);
    expect(state.messages[0].status).toBe("forwarding_confirmation");
    expect(state.events.at(-1)?.type).toBe("email.forwarding_confirmation");
    expect(JSON.stringify(state.everything)).not.toContain("has requested");
  });
  it("is not fooled by another sender, or by Gmail's name with failed sender checks", async () => {
    expect(gmailForwardingCode(gmail({ From: "forwarding-noreply@google.com.evil.test", FromFull: { Email: "forwarding-noreply@google.com.evil.test" } }))).toBeNull();
    expect(gmailForwardingCode(gmail({ Subject: "Gmail Forwarding Confirmation" }))).toBeNull();
    const { deps, state } = fakeDeps();
    await handleInboundEmail(post(gmail({ Headers: [{ Name: "Received-SPF", Value: "Fail (sender not authorised)" }] })), deps);
    expect(state.codes).toEqual([]);
    expect(state.messages[0]).toMatchObject({ status: "ignored" });
    expect(senderChecksFailed([{ Name: "Authentication-Results", Value: "spf=pass; dkim=fail" }])).toBe(true);
    expect(senderChecksFailed([{ Name: "Authentication-Results", Value: "spf=pass; dkim=pass" }])).toBe(false);
  });
});
