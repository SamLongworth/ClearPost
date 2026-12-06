const TZ = "Europe/London";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type Parts = { day: number; month: number; year: number; hh: string; mm: string; ss: string };

const partsFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function parts(input: Date | string): Parts {
  const d = typeof input === "string" ? new Date(input) : input;
  const o: Record<string, string> = {};
  for (const p of partsFormatter.formatToParts(d)) o[p.type] = p.value;
  return { day: +o.day, month: +o.month, year: +o.year, hh: o.hour, mm: o.minute, ss: o.second };
}

/** 28 Nov 2026 (Europe/London). */
export function formatDate(input: Date | string): string {
  const p = parts(input);
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}`;
}

/** 28 Nov 2026 16:02:31 (Europe/London). */
export function formatDateTime(input: Date | string): string {
  const p = parts(input);
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year} ${p.hh}:${p.mm}:${p.ss}`;
}

/** 16:02:31 today, otherwise 28 Nov 16:02:31. */
export function formatSyncTime(input: Date | string, now: Date = new Date()): string {
  const p = parts(input);
  const n = parts(now);
  const time = `${p.hh}:${p.mm}:${p.ss}`;
  if (p.day === n.day && p.month === n.month && p.year === n.year) return time;
  return `${p.day} ${MONTHS[p.month - 1]} ${time}`;
}

/** Today 22:41 or 28 Nov 16:20, for activity lists. */
export function formatActivityTime(input: Date | string, now: Date = new Date()): string {
  const p = parts(input);
  const n = parts(now);
  const hm = `${p.hh}:${p.mm}`;
  if (p.day === n.day && p.month === n.month && p.year === n.year) return `Today ${hm}`;
  return `${p.day} ${MONTHS[p.month - 1]} ${hm}`;
}

/** The UTC instant of midnight in Europe/London on the given day (handles BST). */
export function londonMidnight(year: number, month1to12: number, day: number): Date {
  const guess = Date.UTC(year, month1to12 - 1, day);
  const p = parts(new Date(guess));
  const londonAsUtc = Date.UTC(p.year, p.month - 1, p.day, +p.hh, +p.mm, +p.ss);
  return new Date(guess - (londonAsUtc - guess));
}

/** Monday 00:00 of the current week in Europe/London, as a UTC instant ("this week" in the review queue). */
export function londonWeekStart(now: Date = new Date()): Date {
  const p = parts(now);
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay(); // 0 = Sunday
  const back = (weekday + 6) % 7; // days since Monday
  const monday = new Date(Date.UTC(p.year, p.month - 1, p.day - back));
  return londonMidnight(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate());
}

/** [start, end) of a "YYYY-MM" period in Europe/London, or null if malformed. */
export function periodRange(period: string): { start: Date; end: Date; year: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m) return null;
  const year = +m[1];
  const month = +m[2];
  if (month < 1 || month > 12) return null;
  const start = londonMidnight(year, month, 1);
  const end = month === 12 ? londonMidnight(year + 1, 1, 1) : londonMidnight(year, month + 1, 1);
  return { start, end, year, month };
}

/** Today's date (YYYY-MM-DD) in Europe/London. */
export function londonToday(now: Date = new Date()): string {
  const p = parts(now);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

const FULL_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function formatMonthLong(year: number, month1to12: number): string {
  return `${FULL_MONTHS[month1to12 - 1]} ${year}`;
}

/** "S. Longworth" from "Sam Longworth". */
export function shortName(full: string): string {
  const words = full.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return full.trim();
  return `${words[0][0].toUpperCase()}. ${words[words.length - 1]}`;
}

/** "Nov 2026". */
export function formatMonth(year: number, month1to12: number): string {
  return `${MONTHS[month1to12 - 1]} ${year}`;
}

/** The last n calendar months in Europe/London, newest first. */
export function recentMonths(n: number, now: Date = new Date()): { value: string; label: string }[] {
  const p = parts(now);
  const out: { value: string; label: string }[] = [];
  let y = p.year;
  let m = p.month;
  for (let i = 0; i < n; i++) {
    out.push({ value: `${y}-${String(m).padStart(2, "0")}`, label: formatMonth(y, m) });
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

/**
 * Table amounts: thousands separators, two decimals, no currency symbol.
 * Negatives go in brackets: (82.50). Accepts pence-free decimals as number or numeric string.
 */
export function formatAmount(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) return "";
  const abs = Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 && Math.round(Math.abs(n) * 100) > 0 ? `(${abs})` : abs;
}

/** KPIs and headings: £14,862.40, or (£82.50) for negatives. */
export function formatMoney(value: number | string): string {
  const n = typeof value === "string" ? Number(value) : value;
  const body = formatAmount(Math.abs(n));
  return n < 0 && body !== "0.00" ? `(£${body})` : `£${body}`;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0][0];
  const last = words.length > 1 ? words[words.length - 1][0] : "";
  return (first + last).toUpperCase();
}
