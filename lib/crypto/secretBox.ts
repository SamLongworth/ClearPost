import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/*
  AES-256-GCM with versioned keys.

  ENCRYPTION_KEYS      comma-separated "version:base64key" pairs, e.g. "1:AbC...=,2:XyZ...="
                       Each key is 32 random bytes, base64 encoded.
  ENCRYPTION_KEY_CURRENT  the version used for new encryption (defaults to the highest).

  The stored payload is base64url(iv[12] | tag[16] | ciphertext). The key version is stored
  next to it (a separate column), so old rows stay readable while keys rotate.
  `aad` binds a ciphertext to its row (for example the connection id), so a ciphertext
  copied to another row will not decrypt.
*/

export type Keyring = { current: number; keys: Map<number, Buffer> };
export type Sealed = { ciphertext: string; keyVersion: number };

export class SecretBoxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretBoxError";
  }
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

export function parseKeyring(keysVar: string | undefined, currentVar?: string | undefined): Keyring {
  if (!keysVar || !keysVar.trim()) throw new SecretBoxError("ENCRYPTION_KEYS is not set.");
  const keys = new Map<number, Buffer>();
  for (const part of keysVar.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const sep = trimmed.indexOf(":");
    if (sep < 1) throw new SecretBoxError("ENCRYPTION_KEYS entries must look like version:base64key.");
    const version = Number(trimmed.slice(0, sep));
    if (!Number.isInteger(version) || version < 1 || version > 32767) {
      throw new SecretBoxError("Encryption key versions must be whole numbers from 1 to 32767.");
    }
    const key = Buffer.from(trimmed.slice(sep + 1), "base64");
    if (key.length !== 32) throw new SecretBoxError(`Encryption key version ${version} is not 32 bytes.`);
    if (keys.has(version)) throw new SecretBoxError(`Encryption key version ${version} appears twice.`);
    keys.set(version, key);
  }
  if (keys.size === 0) throw new SecretBoxError("ENCRYPTION_KEYS has no keys.");
  const current = currentVar && currentVar.trim() ? Number(currentVar) : Math.max(...keys.keys());
  if (!keys.has(current)) throw new SecretBoxError("ENCRYPTION_KEY_CURRENT does not match any key in ENCRYPTION_KEYS.");
  return { current, keys };
}

let cached: Keyring | null = null;
/** Keyring from environment variables. Server only. */
export function keyringFromEnv(): Keyring {
  if (!cached) cached = parseKeyring(process.env.ENCRYPTION_KEYS, process.env.ENCRYPTION_KEY_CURRENT);
  return cached;
}

export function seal(plaintext: string, aad: string, keyring: Keyring): Sealed {
  const key = keyring.keys.get(keyring.current)!;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { ciphertext: Buffer.concat([iv, tag, ct]).toString("base64url"), keyVersion: keyring.current };
}

export function open(sealed: Sealed, aad: string, keyring: Keyring): string {
  const key = keyring.keys.get(sealed.keyVersion);
  if (!key) throw new SecretBoxError(`No encryption key with version ${sealed.keyVersion} is configured.`);
  const raw = Buffer.from(sealed.ciphertext, "base64url");
  if (raw.length < IV_BYTES + TAG_BYTES) throw new SecretBoxError("Ciphertext is too short.");
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ct = raw.subarray(IV_BYTES + TAG_BYTES);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch {
    // Never include the payload in the message.
    throw new SecretBoxError("Decryption failed: wrong key, wrong row, or tampered data.");
  }
}

/** True when a row was sealed with an older key and should be re-sealed. */
export function needsRotation(sealed: Sealed, keyring: Keyring): boolean {
  return sealed.keyVersion !== keyring.current;
}
