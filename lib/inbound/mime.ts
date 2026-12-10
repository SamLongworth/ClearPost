// Reading the attachments out of an email that was forwarded AS an attachment (an .eml file, message/rfc822).
// Outlook's "Forward as attachment" sends the original email inside the new one, so the invoice PDF is one level
// down. This is a small, strictly bounded MIME reader for that one job: it finds attached files (with their
// names) in multipart messages, nested forwarded messages included, and decodes base64 or quoted-printable
// bodies. Everything else (text, HTML, headers) is ignored and never kept. Pure; no imports.
//
// Limits keep a hostile file from costing much: at most MAX_DEPTH levels of nesting, MAX_PARTS parts in all,
// MAX_FILES files returned, and MAX_BYTES of decoded files.

export const MIME_LIMITS = { MAX_DEPTH: 4, MAX_PARTS: 60, MAX_FILES: 20, MAX_BYTES: 25 * 1024 * 1024 } as const;

export type MimeFile = { name: string; contentType: string; bytes: Uint8Array };

type Headers = Map<string, string>;

const latin1 = (b: Uint8Array) => Buffer.from(b).toString("latin1");

/** Header block and body, split at the first blank line (CRLF or LF). */
function splitMessage(raw: string): { headers: Headers; body: string } {
  const m = raw.match(/\r?\n\r?\n/);
  const head = m ? raw.slice(0, m.index) : raw;
  const body = m ? raw.slice((m.index ?? 0) + m[0].length) : "";
  const headers: Headers = new Map();
  // Unfold continuation lines, then read "Name: value".
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) headers.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim());
  }
  return { headers, body };
}

/** A header's main value and its parameters (boundary, name, filename, filename*). */
function parseHeader(value: string | undefined): { value: string; params: Map<string, string> } {
  const params = new Map<string, string>();
  if (!value) return { value: "", params };
  const [main, ...rest] = value.split(";");
  for (const p of rest) {
    const i = p.indexOf("=");
    if (i < 0) continue;
    const k = p.slice(0, i).trim().toLowerCase();
    let v = p.slice(i + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    params.set(k, v);
  }
  return { value: main.trim().toLowerCase(), params };
}

/** RFC 2231 (filename*=UTF-8''...) and RFC 2047 (=?UTF-8?B?...?=) encoded names, best effort. */
function decodeName(params: Map<string, string>, key: "filename" | "name"): string | null {
  const star = params.get(`${key}*`);
  if (star) {
    const m = star.match(/^[^']*'[^']*'(.*)$/);
    try {
      return decodeURIComponent(m ? m[1] : star);
    } catch {
      return m ? m[1] : star;
    }
  }
  const plain = params.get(key);
  if (!plain) return null;
  return plain.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_all, _cs, enc: string, text: string) => {
    try {
      if (enc.toUpperCase() === "B") return Buffer.from(text, "base64").toString("utf8");
      return Buffer.from(text.replace(/_/g, " ").replace(/=([0-9A-Fa-f]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
    } catch {
      return text;
    }
  });
}

function decodeBody(body: string, encoding: string): Uint8Array {
  const enc = encoding.toLowerCase();
  if (enc === "base64") return new Uint8Array(Buffer.from(body.replace(/[^A-Za-z0-9+/=]/g, ""), "base64"));
  if (enc === "quoted-printable") {
    const s = body.replace(/=\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
    return new Uint8Array(Buffer.from(s, "latin1"));
  }
  return new Uint8Array(Buffer.from(body, "latin1")); // 7bit, 8bit, binary
}

/** The files attached anywhere in this email, within the limits. Never throws on bad input: it returns less. */
export function extractAttachments(raw: Uint8Array): MimeFile[] {
  const files: MimeFile[] = [];
  let parts = 0;
  let bytes = 0;

  const walk = (text: string, depth: number) => {
    if (depth > MIME_LIMITS.MAX_DEPTH || parts >= MIME_LIMITS.MAX_PARTS || files.length >= MIME_LIMITS.MAX_FILES) return;
    parts++;
    const { headers, body } = splitMessage(text);
    const type = parseHeader(headers.get("content-type") ?? "text/plain");
    const disposition = parseHeader(headers.get("content-disposition"));

    if (type.value.startsWith("multipart/")) {
      const boundary = type.params.get("boundary");
      if (!boundary) return;
      const delimiter = `--${boundary}`;
      const pieces = body.split(delimiter);
      for (const piece of pieces.slice(1)) {
        if (piece.startsWith("--")) break; // the closing delimiter
        walk(piece.replace(/^\r?\n/, ""), depth + 1);
        if (parts >= MIME_LIMITS.MAX_PARTS || files.length >= MIME_LIMITS.MAX_FILES) return;
      }
      return;
    }
    if (type.value === "message/rfc822") {
      // A forwarded email inside this one: read it as an email (its own encoding may wrap it).
      const inner = decodeBody(body, headers.get("content-transfer-encoding") ?? "7bit");
      walk(latin1(inner), depth + 1);
      return;
    }
    const name = decodeName(disposition.params, "filename") ?? decodeName(type.params, "name");
    const isFile = disposition.value === "attachment" || disposition.value === "inline" ? !!name || /^(application\/pdf|image\/(png|jpeg))$/.test(type.value) : !!name;
    if (!isFile) return;
    const decoded = decodeBody(body, headers.get("content-transfer-encoding") ?? "7bit");
    if (bytes + decoded.length > MIME_LIMITS.MAX_BYTES) return;
    bytes += decoded.length;
    files.push({ name: name ?? "attachment", contentType: type.value, bytes: decoded });
  };

  walk(latin1(raw), 0);
  return files;
}

/** An attachment that is a whole email (forwarded as an attachment). */
export function isForwardedEmail(a: { Name?: unknown; ContentType?: unknown }): boolean {
  const type = typeof a.ContentType === "string" ? a.ContentType.toLowerCase() : "";
  const name = typeof a.Name === "string" ? a.Name.toLowerCase() : "";
  return type.startsWith("message/rfc822") || name.endsWith(".eml");
}

/** Outlook's own item format (.msg): a binary file Clearpost does not open. */
export function isOutlookItem(a: { Name?: unknown; ContentType?: unknown }): boolean {
  const type = typeof a.ContentType === "string" ? a.ContentType.toLowerCase() : "";
  const name = typeof a.Name === "string" ? a.Name.toLowerCase() : "";
  return type === "application/vnd.ms-outlook" || name.endsWith(".msg");
}
