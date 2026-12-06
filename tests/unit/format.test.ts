import { describe, expect, it } from "vitest";
import {
  londonWeekStart,
  formatActivityTime,
  formatAmount,
  formatDate,
  formatDateTime,
  formatMoney,
  formatSyncTime,
  initials,
  periodRange,
  recentMonths,
  shortName,
} from "@/lib/format";

describe("dates (Europe/London)", () => {
  it("formats a date", () => {
    expect(formatDate("2026-11-28T16:02:31Z")).toBe("28 Nov 2026");
  });
  it("formats a timestamp to the second", () => {
    expect(formatDateTime("2026-11-28T16:02:31Z")).toBe("28 Nov 2026 16:02:31");
  });
  it("applies British Summer Time", () => {
    expect(formatDateTime("2026-07-01T12:00:00Z")).toBe("1 Jul 2026 13:00:00");
  });
  it("shows only the time for a same-day sync", () => {
    const now = new Date("2026-11-30T23:00:00Z");
    expect(formatSyncTime("2026-11-30T22:41:07Z", now)).toBe("22:41:07");
    expect(formatSyncTime("2026-11-28T22:41:07Z", now)).toBe("28 Nov 22:41:07");
  });
  it("labels activity as Today or by date", () => {
    const now = new Date("2026-11-30T23:00:00Z");
    expect(formatActivityTime("2026-11-30T22:41:00Z", now)).toBe("Today 22:41");
    expect(formatActivityTime("2026-11-28T16:20:00Z", now)).toBe("28 Nov 16:20");
  });
  it("lists recent months across a year boundary, newest first", () => {
    const months = recentMonths(3, new Date("2027-01-15T12:00:00Z"));
    expect(months.map((m) => m.label)).toEqual(["Jan 2027", "Dec 2026", "Nov 2026"]);
    expect(months[0].value).toBe("2027-01");
  });
});

describe("amounts", () => {
  it("adds separators and two decimals, with no symbol", () => {
    expect(formatAmount(11922)).toBe("11,922.00");
    expect(formatAmount("1240")).toBe("1,240.00");
  });
  it("puts negatives in brackets", () => {
    expect(formatAmount(-82.5)).toBe("(82.50)");
    expect(formatAmount("-1099")).toBe("(1,099.00)");
  });
  it("never shows negative zero", () => {
    expect(formatAmount(-0)).toBe("0.00");
  });
  it("returns an empty string for missing values", () => {
    expect(formatAmount(null)).toBe("");
    expect(formatAmount(undefined)).toBe("");
  });
  it("adds the pound sign for headings and KPIs", () => {
    expect(formatMoney(14862.4)).toBe("£14,862.40");
    expect(formatMoney(-82.5)).toBe("(£82.50)");
  });
});

describe("periods", () => {
  it("gives London month boundaries, including British Summer Time", () => {
    const nov = periodRange("2026-11")!;
    expect(nov.start.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(nov.end.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    const jul = periodRange("2026-07")!;
    expect(jul.start.toISOString()).toBe("2026-06-30T23:00:00.000Z");
    expect(periodRange("2026-13")).toBeNull();
    expect(periodRange("nope")).toBeNull();
  });
  it("shortens names for the approver column", () => {
    expect(shortName("Sam Longworth")).toBe("S. Longworth");
    expect(shortName("viewer")).toBe("viewer");
  });
});

describe("initials", () => {
  it("uses first and last word", () => {
    expect(initials("Sam Longworth")).toBe("SL");
    expect(initials("Cher")).toBe("C");
    expect(initials("")).toBe("?");
  });
});

describe("londonWeekStart (the review queue's 'Posted this week')", () => {
  it("is Monday 00:00 London time, in winter (GMT) and summer (BST)", () => {
    // Sunday 6 Dec 2026, evening: the week began Monday 30 Nov at 00:00 GMT.
    expect(londonWeekStart(new Date("2026-12-06T22:00:00Z")).toISOString()).toBe("2026-11-30T00:00:00.000Z");
    // Monday itself, just after midnight: the week began that midnight.
    expect(londonWeekStart(new Date("2026-11-30T00:05:00Z")).toISOString()).toBe("2026-11-30T00:00:00.000Z");
    // Wednesday 15 Jul 2026 (BST): Monday 13 Jul 00:00 London is 23:00 UTC on Sunday.
    expect(londonWeekStart(new Date("2026-07-15T12:00:00Z")).toISOString()).toBe("2026-07-12T23:00:00.000Z");
    // Sunday 23:30 UTC in summer is already Monday 00:30 in London: a new week.
    expect(londonWeekStart(new Date("2026-07-19T23:30:00Z")).toISOString()).toBe("2026-07-19T23:00:00.000Z");
  });
});
