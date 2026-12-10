import { createHash } from "node:crypto";

/** SHA-256 of the file bytes, lower-case hex. Used for file-hash duplicate detection. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
