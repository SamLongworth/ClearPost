/* The organisation settings form, checked before it reaches the database (which checks again). Pure. */

export const RETENTION_RANGE = { min: 1, max: 365 } as const;
export const CONFIDENCE_RANGE = { min: 50, max: 100 } as const;

export type ParsedOrgSettings = { ok: true; retentionDays: number; readyConfidence: number } | { ok: false; error: string };

const whole = (v: unknown): number | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return /^\d{1,4}$/.test(s) ? Number(s) : null;
};

export function parseOrgSettings(retention: unknown, confidence: unknown): ParsedOrgSettings {
  const r = whole(retention);
  const c = whole(confidence);
  if (r === null || r < RETENTION_RANGE.min || r > RETENTION_RANGE.max) return { ok: false, error: `Keep documents for a whole number of days from ${RETENTION_RANGE.min} to ${RETENTION_RANGE.max}.` };
  if (c === null || c < CONFIDENCE_RANGE.min || c > CONFIDENCE_RANGE.max) return { ok: false, error: `The coding confidence must be a whole number from ${CONFIDENCE_RANGE.min} to ${CONFIDENCE_RANGE.max}.` };
  return { ok: true, retentionDays: r, readyConfidence: c };
}
