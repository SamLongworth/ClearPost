// Errors and error descriptions for background jobs. Nothing here ever includes an error MESSAGE from a
// library or the database, because those can echo the values being written (invoice contents, bank details).

/** A database failure, carrying the Postgres error code only. */
export class PersistenceError extends Error {
  public readonly code: string | null;
  constructor(what: string, code: string | null | undefined, action: "save" | "load" = "save") {
    super(`Could not ${action} ${what}${code ? ` (database code ${code})` : ""}.`);
    this.name = "PersistenceError";
    this.code = code ?? null;
  }
}

/**
 * A diagnosable description of an unexpected error WITHOUT its message: the error type, any short
 * error code, and where it was thrown (stack frames only). Used for the server log so failures can be
 * investigated without document contents, bank details or keys ever reaching it.
 */
export function describeUnexpected(err: unknown): string {
  if (!(err instanceof Error)) return `non-error value of type ${typeof err}`;
  const parts = [err.name || "Error"];
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string" && /^[A-Za-z0-9_.-]{1,32}$/.test(code)) parts.push(`code ${code}`);
  const frames = (err.stack ?? "")
    .split("\n")
    .slice(1) // the first line repeats the message
    .map((l) => l.trim())
    .filter((l) => l.startsWith("at "))
    .slice(0, 4)
    // Frames hold file paths and line numbers only; drop anything in parentheses that is not a location.
    .map((l) => l.replace(/\(([^)]*)\)/, (_m, loc: string) => (/:\d+:\d+$/.test(loc) ? `(${loc})` : "")));
  return frames.length ? `${parts.join(", ")} ${frames.join(" | ")}` : parts.join(", ");
}
