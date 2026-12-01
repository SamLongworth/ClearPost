import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleInboundEmail, invoiceIdFor, tokenFrom } from "../../lib/inbound/handler";
import type { InboundDeps, InboundMessageRecord } from "../../lib/inbound/handler";

const TOKEN = "0123456789abcdef0123456789abcdef";
const CREDS = { user: "postmark", password: "test-only-password" };
const sample = readFileSync(join(process.cwd(), "tests", "fixtures", "postmark", "inbound-invoice.json"), "utf8");
const payload = (over: Record<string, unknown> = {}, token = TOKEN, messageId = "msg-1") => ({ ...JSON.parse(sample.replaceAll("{{TOKEN}}", token).replaceAll("{{MESSAGE_ID}}", messageId)), ...over });

function fakeDeps(over: Partial<InboundDeps> = {}) {
  const state = { stored: [] as { tenantId: string; invoiceId: string; mime: string; fileName: string; bytes: number }[], messages: [] as { record: InboundMessageRecord; invoiceIds: string[] }[], queued: [] as string[], seenArgs: [] as unknown[] };
  const deps: InboundDeps = {
    credentials: CREDS,
    tenantByToken: async (t) => (t === TOKEN ? { id: "tenant-1" } : null),
    alreadyHandled: async (tenantId, id) => state.messages.some((m) => m.record.tenantId === tenantId && m.record.providerMessageId === id),
    storeInvoice: async (input) => {
      state.seenArgs.push(input);
      if (!state.stored.some((s) => s.invoiceId === input.invoiceId)) state.stored.push({ tenantId: input.tenantId, invoiceId: input.invoiceId, mime: input.mime, fileName: input.fileName, bytes: input.bytes.length });
    },
    recordMessage: async (record, invoiceIds) => {
      state.seenArgs.push(record);
      state.messages.push({ record, invoiceIds });
    },
    queueIntake: async (_t, ids) => {
      state.queued.push(...ids);
    },
    ...over,
  };
  return { deps, state };
}

const post = (body: unknown, auth: string | null = `Basic ${Buffer.from(`${CREDS.user}:${CREDS.password}`).toString("base64")}`) =>
  new Request("https://clearpost.example.test/api/intake/postmark", {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("inbound email: who may post", () => {
  it("refuses missing or wrong credentials with 403 (which also stops Postmark retrying)", async () => {
    const { deps, state } = fakeDeps();
    expect((await handleInboundEmail(post(payload(), null), deps)).status).toBe(403);
    expect((await handleInboundEmail(post(payload(), `Basic ${Buffer.from("postmark:wrong").toString("base64")}`), deps)).status).toBe(403);
    expect(state.stored).toHaveLength(0);
  });
  it("accepts nothing until credentials are configured", async () => {
    const { deps } = fakeDeps({ credentials: null });
    expect((await handleInboundEmail(post(payload()), deps)).status).toBe(503);
  });
  it("answers 200 and stores nothing for an unknown token, so tokens cannot be probed", async () => {
    const { deps, state } = fakeDeps();
    const res = await handleInboundEmail(post(payload({}, "ffffffffffffffffffffffffffffffff")), deps);
    expect(res.status).toBe(200);
    expect(state.stored).toHaveLength(0);
    expect(state.messages).toHaveLength(0);
  });
  it("rejects anything but a JSON object, and only POST", async () => {
    const { deps } = fakeDeps();
    expect((await handleInboundEmail(post("not json"), deps)).status).toBe(400);
    expect((await handleInboundEmail(post([1, 2]), deps)).status).toBe(400);
    expect((await handleInboundEmail(new Request("https://x.test/", { method: "GET" }), deps)).status).toBe(405);
  });
});

describe("inbound email: what is kept", () => {
  it("stores the PDF as an invoice, skips the logo, records the message and queues intake", async () => {
    const { deps, state } = fakeDeps();
    expect((await handleInboundEmail(post(payload()), deps)).status).toBe(200);
    expect(state.stored).toEqual([{ tenantId: "tenant-1", invoiceId: invoiceIdFor("tenant-1", "msg-1", 0), mime: "application/pdf", fileName: "BP-INBOUND-1.pdf", bytes: expect.any(Number) }]);
    expect(state.queued).toEqual([invoiceIdFor("tenant-1", "msg-1", 0)]);
    expect(state.messages[0].record).toMatchObject({ providerMessageId: "msg-1", fromAddress: "accounts@brightwell.example.test", attachmentCount: 2, acceptedCount: 1, status: "processed", reason: null });
  });
  it("never passes the subject line or body to anything that stores", async () => {
    const { deps, state } = fakeDeps();
    await handleInboundEmail(post(payload()), deps);
    const seen = JSON.stringify(state.seenArgs, (_k, v) => (v instanceof Uint8Array ? `<${v.length} bytes>` : v));
    expect(seen).not.toContain("confidential subject");
    expect(seen).not.toContain("Body text");
  });
  it("is idempotent: a retried delivery creates nothing new", async () => {
    const { deps, state } = fakeDeps();
    await handleInboundEmail(post(payload()), deps);
    await handleInboundEmail(post(payload()), deps);
    expect(state.stored).toHaveLength(1);
    expect(state.messages).toHaveLength(1);
    expect(invoiceIdFor("t", "m", 0)).toBe(invoiceIdFor("t", "m", 0));
    expect(invoiceIdFor("t", "m", 0)).not.toBe(invoiceIdFor("t", "m", 1));
    expect(invoiceIdFor("t", "m", 0)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("never drops an oversized attachment silently: the message is recorded as too large with a reason", async () => {
    const { deps, state } = fakeDeps({ limits: { maxBodyBytes: 50 * 1024 * 1024, maxFileBytes: 1000, maxAttachments: 20 } });
    await handleInboundEmail(post(payload()), deps);
    expect(state.messages[0].record.status).toBe("too_large");
    expect(state.messages[0].record.reason).toMatch(/BP-INBOUND-1\.pdf: over .* Upload them in Clearpost instead/);
  });
  it("records an email with no usable attachment as ignored, with a reason", async () => {
    const { deps, state } = fakeDeps();
    await handleInboundEmail(post(payload({ Attachments: [] })), deps);
    expect(state.messages[0].record).toMatchObject({ status: "ignored", reason: "The email had no attachments.", acceptedCount: 0 });
    expect(state.queued).toEqual([]);
  });
  it("reads the token from MailboxHash, the To list or the original recipient", () => {
    expect(tokenFrom({ MailboxHash: TOKEN })).toBe(TOKEN);
    expect(tokenFrom({ ToFull: [{ MailboxHash: TOKEN.toUpperCase() }] })).toBe(TOKEN);
    expect(tokenFrom({ OriginalRecipient: `invoices+${TOKEN}@x.test` })).toBe(TOKEN);
    expect(tokenFrom({ MailboxHash: "short" })).toBeNull();
  });
});
