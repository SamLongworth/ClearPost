import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { needsRotation, open, parseKeyring, seal, SecretBoxError } from "@/lib/crypto/secretBox";

const k1 = randomBytes(32).toString("base64");
const k2 = randomBytes(32).toString("base64");

describe("parseKeyring", () => {
  it("parses versioned keys and defaults to the highest version", () => {
    const ring = parseKeyring(`1:${k1},2:${k2}`);
    expect(ring.current).toBe(2);
    expect(ring.keys.size).toBe(2);
  });
  it("honours ENCRYPTION_KEY_CURRENT", () => {
    expect(parseKeyring(`1:${k1},2:${k2}`, "1").current).toBe(1);
  });
  it("rejects bad input without echoing key material", () => {
    expect(() => parseKeyring(undefined)).toThrow(SecretBoxError);
    expect(() => parseKeyring("1:short")).toThrow(/not 32 bytes/);
    expect(() => parseKeyring(`x:${k1}`)).toThrow(/whole numbers/);
    expect(() => parseKeyring(`1:${k1},1:${k2}`)).toThrow(/twice/);
    expect(() => parseKeyring(`1:${k1}`, "3")).toThrow(/does not match/);
    try {
      parseKeyring("1:short");
    } catch (e) {
      expect(String(e)).not.toContain("short");
    }
  });
});

describe("seal and open", () => {
  const ring = parseKeyring(`1:${k1}`);

  it("round-trips", () => {
    const sealed = seal("secret-token", "row-1", ring);
    expect(sealed.keyVersion).toBe(1);
    expect(sealed.ciphertext).not.toContain("secret-token");
    expect(open(sealed, "row-1", ring)).toBe("secret-token");
  });

  it("uses a fresh IV each time", () => {
    expect(seal("x", "a", ring).ciphertext).not.toBe(seal("x", "a", ring).ciphertext);
  });

  it("refuses a ciphertext moved to another row (AAD)", () => {
    const sealed = seal("secret-token", "row-1", ring);
    expect(() => open(sealed, "row-2", ring)).toThrow(SecretBoxError);
  });

  it("detects tampering", () => {
    const sealed = seal("secret-token", "row-1", ring);
    const raw = Buffer.from(sealed.ciphertext, "base64url");
    raw[raw.length - 1] ^= 1;
    expect(() => open({ ...sealed, ciphertext: raw.toString("base64url") }, "row-1", ring)).toThrow(/tampered/);
  });

  it("supports rotation: old rows still open, new rows use the new key", () => {
    const old = seal("v1-data", "row", parseKeyring(`1:${k1}`));
    const rotated = parseKeyring(`1:${k1},2:${k2}`);
    expect(open(old, "row", rotated)).toBe("v1-data");
    expect(needsRotation(old, rotated)).toBe(true);
    const fresh = seal("v2-data", "row", rotated);
    expect(fresh.keyVersion).toBe(2);
    expect(needsRotation(fresh, rotated)).toBe(false);
  });

  it("fails clearly when a key version is missing", () => {
    const sealed = seal("x", "row", parseKeyring(`2:${k2}`));
    expect(() => open(sealed, "row", ring)).toThrow(/version 2/);
  });
});
