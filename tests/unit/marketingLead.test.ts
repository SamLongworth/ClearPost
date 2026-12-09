// The walkthrough form's rules (docs/leads.md): validation shared by the browser and the server, the signed
// timestamp, the IP hash, and the endpoint's protections.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { ERP_OPTIONS, LIMITS, validateLead , storedComment, commentRoom } from "@/lib/marketing/lead";
import { MAX_AGE_MS, MIN_FILL_MS, checkFormToken, clientIp, hashIp, issueFormToken } from "@/lib/marketing/leadServer";

const SECRET = "test-secret-test-secret-test-secret-12";
const ENV = { MARKETING_LEAD_SECRET: SECRET };

describe("validateLead", () => {
  const good = { email: " Sam@Example.co.uk ", erp: "Xero", erpOther: "", comment: "" };

  it("accepts a valid request, trims it, and stores empty optional fields as null", () => {
    const r = validateLead(good);
    expect(r).toEqual({ ok: true, value: { email: "Sam@Example.co.uk", phone: null, erp: "Xero", erpOther: null, comment: null } });
  });

  it("takes an optional phone number, and refuses one that is not a number", () => {
    const ok = validateLead({ ...good, phone: " 07700 900123 " });
    expect(ok).toMatchObject({ ok: true, value: { phone: "07700 900123" } });
    expect(validateLead({ ...good, phone: "+44 (0)20 7946 0000" }).ok).toBe(true);
    for (const phone of ["abc", "12345", "0770090012x", "1".repeat(31)]) {
      const r = validateLead({ ...good, phone });
      expect(r.ok, phone).toBe(false);
      if (!r.ok) expect(r.errors.phone).toBeTruthy();
    }
  });

  it("keeps the phone number and comment inside the 500 characters they share in the comment column", () => {
    expect(storedComment(null, "Hello")).toBe("Hello");
    expect(storedComment("07700 900123", null)).toBe("Phone: 07700 900123");
    expect(storedComment("07700 900123", "Hello")).toBe("Phone: 07700 900123\nHello");
    const phone = "07700 900123";
    const room = commentRoom(phone);
    expect(storedComment(phone, "x".repeat(room))!.length).toBe(500);
    expect(validateLead({ ...good, phone, comment: "x".repeat(room) }).ok).toBe(true);
    expect(validateLead({ ...good, phone, comment: "x".repeat(room + 1) }).ok).toBe(false);
  });

  it.each(ERP_OPTIONS)("accepts %s", (erp) => {
    const r = validateLead({ ...good, erp, erpOther: erp === "Other" ? "Pastel" : "" });
    expect(r.ok).toBe(true);
  });

  it("requires a work email and a well-formed one", () => {
    for (const email of ["", "   ", "nope", "a@b", "a b@c.com", `${"x".repeat(250)}@a.co`]) {
      const r = validateLead({ ...good, email });
      expect(r.ok, email).toBe(false);
      if (!r.ok) expect(r.errors.email).toBeTruthy();
    }
  });

  it("requires one of the six accounting systems", () => {
    for (const erp of ["", "Pastel", "xero", "Not sure", undefined, 5]) {
      const r = validateLead({ ...good, erp });
      expect(r.ok, String(erp)).toBe(false);
      if (!r.ok) expect(r.errors.erp).toBeTruthy();
    }
  });

  it("requires Which system? only for Other, within 100 characters, on one line", () => {
    expect(validateLead({ ...good, erp: "Other", erpOther: "" }).ok).toBe(false);
    expect(validateLead({ ...good, erp: "Other", erpOther: "   " }).ok).toBe(false);
    expect(validateLead({ ...good, erp: "Other", erpOther: "x".repeat(LIMITS.erpOther + 1) }).ok).toBe(false);
    expect(validateLead({ ...good, erp: "Other", erpOther: "a\nb" }).ok).toBe(false);
    const ok = validateLead({ ...good, erp: "Other", erpOther: "x".repeat(LIMITS.erpOther) });
    expect(ok.ok).toBe(true);
    // For any other choice the text is ignored, not stored.
    const ignored = validateLead({ ...good, erp: "Sage", erpOther: "something" });
    expect(ignored).toMatchObject({ ok: true, value: { erpOther: null } });
  });

  it("limits the comment to 500 characters and keeps its line breaks", () => {
    expect(validateLead({ ...good, comment: "x".repeat(LIMITS.comment + 1) }).ok).toBe(false);
    expect(validateLead({ ...good, comment: "x".repeat(LIMITS.comment) }).ok).toBe(true);
    expect(validateLead({ ...good, comment: "one\r\ntwo" })).toMatchObject({ ok: true, value: { comment: "one\ntwo" } });
    expect(validateLead({ ...good, comment: "bad\u0000text" }).ok).toBe(false);
  });
});

describe("form token", () => {
  const now = 1_800_000_000_000;

  it("accepts a form filled in between 3 seconds and 2 hours after it was issued", () => {
    const t = issueFormToken(now, ENV);
    expect(checkFormToken(t, now + MIN_FILL_MS, ENV)).toBe("ok");
    expect(checkFormToken(t, now + 60_000, ENV)).toBe("ok");
    expect(checkFormToken(t, now + MAX_AGE_MS, ENV)).toBe("ok");
  });

  it("refuses a submission under 3 seconds, one older than 2 hours, and one from the future", () => {
    const t = issueFormToken(now, ENV);
    expect(checkFormToken(t, now + MIN_FILL_MS - 1, ENV)).toBe("too_fast");
    expect(checkFormToken(t, now + MAX_AGE_MS + 1, ENV)).toBe("expired");
    expect(checkFormToken(t, now - 1, ENV)).toBe("invalid");
  });

  it("refuses a missing, malformed, altered or differently signed token", () => {
    const t = issueFormToken(now, ENV);
    const [issued, sig] = t.split(".");
    for (const bad of [undefined, "", "abc", `${Number(issued) - 10_000}.${sig}`, `${issued}.${sig.slice(0, -2)}xx`, issueFormToken(now, { MARKETING_LEAD_SECRET: `${SECRET}-other` })]) {
      expect(checkFormToken(bad, now + 10_000, ENV), String(bad)).toBe("invalid");
    }
  });

  it("is empty, and nothing validates, when no secret is configured or it is too short", () => {
    expect(issueFormToken(now, {})).toBe("");
    expect(issueFormToken(now, { MARKETING_LEAD_SECRET: "short" })).toBe("");
    expect(checkFormToken(issueFormToken(now, ENV), now + 10_000, {})).toBe("invalid");
  });
});

describe("IP hash", () => {
  it("is a keyed hash: not the address, stable for one secret, different for another", () => {
    const h = hashIp("203.0.113.9", ENV)!;
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain("203");
    expect(hashIp("203.0.113.9", ENV)).toBe(h);
    expect(hashIp("203.0.113.10", ENV)).not.toBe(h);
    expect(hashIp("203.0.113.9", { MARKETING_LEAD_SECRET: `${SECRET}-other` })).not.toBe(h);
    expect(hashIp("203.0.113.9", {})).toBeNull();
  });

  it("reads the first forwarded address", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe("203.0.113.9");
    expect(clientIp(new Headers({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

// The endpoint, with the database replaced by a stand-in that counts per IP hash like the real function does.
const rpc = vi.fn();
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: () => ({ rpc }) }));

describe("POST /api/marketing/lead", () => {
  const FIVE_SECONDS_AGO = () => issueFormToken(Date.now() - 5_000);
  const valid = () => ({ email: "sam@example.co.uk", erp: "Xero", erpOther: "", comment: "", website: "", token: FIVE_SECONDS_AGO() });
  const counts = new Map<string, number>();

  async function post(body: unknown, headers: Record<string, string> = {}, contentType = "application/json") {
    const { POST } = await import("@/app/api/marketing/lead/route");
    const payload = contentType === "application/json" ? JSON.stringify(body) : new URLSearchParams(body as Record<string, string>).toString();
    return POST(new NextRequest("http://localhost/api/marketing/lead", { method: "POST", headers: { "content-type": contentType, "x-forwarded-for": "203.0.113.9", ...headers }, body: payload }));
  }

  beforeEach(() => {
    process.env.MARKETING_LEAD_SECRET = SECRET;
    counts.clear();
    rpc.mockReset();
    rpc.mockImplementation(async (_name: string, args: { p_ip_hash: string }) => {
      const n = (counts.get(args.p_ip_hash) ?? 0) + 1;
      counts.set(args.p_ip_hash, n);
      return { data: n > 5 ? "rate_limited" : "ok", error: null };
    });
  });

  it("stores a valid request through the database function, with a hashed IP and nothing else", async () => {
    const res = await post(valid());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    const [name, args] = rpc.mock.calls[0];
    expect(name).toBe("marketing_submit_lead");
    expect(args).toMatchObject({ p_email: "sam@example.co.uk", p_erp: "Xero", p_erp_other: null, p_comment: null });
    expect(args.p_ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(args)).not.toContain("203.0.113.9");
    expect(Object.keys(args).sort()).toEqual(["p_comment", "p_email", "p_erp", "p_erp_other", "p_ip_hash"]);
  });

  it("stores Other with its system name and a comment", async () => {
    const res = await post({ ...valid(), erp: "Other", erpOther: " Pastel ", comment: "Hello" });
    expect(res.status).toBe(200);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_erp: "Other", p_erp_other: "Pastel", p_comment: "Hello" });
  });

  it("answers a filled honeypot with a normal success and stores nothing", async () => {
    const res = await post({ ...valid(), website: "http://spam.example" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects invalid fields with the same messages as the form, and stores nothing", async () => {
    for (const bad of [{ email: "nope" }, { erp: "Pastel" }, { erp: "Other", erpOther: "" }, { erp: "Other", erpOther: "x".repeat(101) }, { comment: "x".repeat(501) }]) {
      const res = await post({ ...valid(), ...bad });
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect((await res.json()).errors).toBeTruthy();
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects a submission under 3 seconds, an old form, and a missing or forged token", async () => {
    for (const token of [issueFormToken(Date.now() - 500), issueFormToken(Date.now() - MAX_AGE_MS - 60_000), "", "1800000000000.forged-signature-forged"]) {
      const res = await post({ ...valid(), token });
      expect(res.status).toBe(400);
      expect((await res.json()).ok).toBe(false);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses the sixth request within the hour from one address with 429, and not another address", async () => {
    for (let i = 0; i < 5; i++) expect((await post(valid())).status).toBe(200);
    const sixth = await post(valid());
    expect(sixth.status).toBe(429);
    expect((await sixth.json()).error).toMatch(/too many/i);
    expect((await post(valid(), { "x-forwarded-for": "198.51.100.77" })).status).toBe(200);
  });

  it("never echoes database errors, and reports failures as a plain message", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "23514", message: 'new row for relation "leads" violates check constraint, Failing row contains (sam@example.co.uk)' } });
    const res = await post(valid());
    expect(res.status).toBe(500);
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain("sam@example.co.uk");
    expect(text).not.toContain("constraint");
  });

  it("is unavailable, not open, when no secret is configured", async () => {
    delete process.env.MARKETING_LEAD_SECRET;
    const res = await post(valid());
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("The form is not available right now.");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers a plain form post (the no-JavaScript fallback) with a short page", async () => {
    const res = await post({ email: "sam@example.co.uk", erp: "Xero", erpOther: "", comment: "", website: "", token: FIVE_SECONDS_AGO() }, {}, "application/x-www-form-urlencoded");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("Thanks, we have your request.");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("refuses an oversized body and a body that is not JSON", async () => {
    expect((await post({ ...valid(), comment: "x".repeat(20_000) })).status).toBe(400);
    const { POST } = await import("@/app/api/marketing/lead/route");
    const res = await POST(new NextRequest("http://localhost/api/marketing/lead", { method: "POST", headers: { "content-type": "application/json" }, body: "not json" }));
    expect(res.status).toBe(400);
  });

  describe("server-side log of where a request stopped", () => {
    type Spy = MockInstance<(...args: unknown[]) => void>;
    type Rec = { stage: string; outcome: string; status: number; reason?: string; fields?: string[]; db?: { code: string; message: string; hint: string } };
    const lines = (spy: Spy): string[] => spy.mock.calls.map((c: unknown[]) => String(c[0]));
    const record = (line: string): Rec => JSON.parse(line.replace("[marketing-lead] ", ""));
    let error: Spy;
    let warn: Spy;
    beforeEach(() => {
      error = vi.spyOn(console, "error").mockImplementation(() => undefined) as unknown as Spy;
      warn = vi.spyOn(console, "warn").mockImplementation(() => undefined) as unknown as Spy;
    });
    const PERSONAL = ["sam@example.co.uk", "203.0.113.9", "Most invoices", "Pastel"];
    const clean = (text: string) => PERSONAL.forEach((p) => expect(text).not.toContain(p));

    it("a database failure: stage, code, message and hint as an error; never the details, the email or the IP", async () => {
      rpc.mockResolvedValue({
        data: null,
        error: { code: "PGRST202", message: "Could not find the function public.marketing_submit_lead in the schema cache (sam@example.co.uk)", hint: "Reload the schema cache", details: "Failing row contains (sam@example.co.uk, Other, Pastel, Most invoices)" },
      });
      const res = await post({ ...valid(), erp: "Other", erpOther: "Pastel", comment: "Most invoices" });
      expect(res.status).toBe(500);
      expect((await res.json()).error).toBe("Something went wrong and your request was not sent.");
      const logged = lines(error).filter((l) => l.startsWith("[marketing-lead]"));
      expect(logged).toHaveLength(1);
      const r = record(logged[0]);
      expect(r).toMatchObject({ stage: "database_insert", outcome: "failed", status: 500, db: { code: "PGRST202", hint: "Reload the schema cache" } });
      expect(r.db!.message).toContain("Could not find the function public.marketing_submit_lead");
      expect(r.db!.message).toContain("[email]");
      expect(logged[0]).not.toContain("Failing row");
      clean(logged[0]);
    });

    it("a thrown database call is logged the same way", async () => {
      rpc.mockRejectedValue(new Error("fetch failed: connect ECONNREFUSED 10.1.2.3:443"));
      expect((await post(valid())).status).toBe(500);
      const r = record(lines(error).find((l) => l.startsWith("[marketing-lead]"))!);
      expect(r).toMatchObject({ stage: "database_insert", outcome: "failed" });
      expect(r.db!.message).toContain("ECONNREFUSED [ip]:443");
    });

    it("each refusal is logged as a warning with its stage, and personal data never", async () => {
      await post({ ...valid(), email: "nope", comment: "Most invoices" });
      await post({ ...valid(), token: issueFormToken(Date.now() - 500) });
      await post({ ...valid(), website: "http://spam.example" });
      for (let i = 0; i < 6; i++) await post(valid());
      delete process.env.MARKETING_LEAD_SECRET;
      await post(valid());
      const warned = lines(warn).filter((l) => l.startsWith("[marketing-lead]")).map(record);
      expect(warned.map((r) => r.stage)).toEqual(["validation", "timestamp", "honeypot", "rate_limit"]);
      expect(warned[0].fields).toEqual(["email"]);
      expect(warned[1].reason).toBe("too_fast");
      const failed = lines(error).filter((l) => l.startsWith("[marketing-lead]")).map(record);
      expect(failed).toEqual([expect.objectContaining({ stage: "secret", outcome: "failed", status: 503 })]);
      clean([...lines(warn), ...lines(error)].join("\n"));
    });
  });
});
