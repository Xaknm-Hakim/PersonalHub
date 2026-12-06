import { describe, expect, it } from "vitest";
import {
  agendaGroups,
  parseDay,
  parseMonth,
  parseView,
  rangeLabel,
  shiftAnchor,
  viewDays,
  weekStartOf
} from "@/lib/calendar-view";
import { dateOnly, todayDateOnly } from "@/lib/domain/dates";

const day = (value: string) => parseDay(value)!;
const keys = (days: Date[]) => days.map((d) => dateOnly(d));

describe("calendar parsing", () => {
  it("accepts only real calendar dates", () => {
    expect(parseDay("2026-12-31")).toEqual(day("2026-12-31"));
    expect(parseDay("2026-02-29")).toBeNull();
    expect(parseDay("2028-02-29")).not.toBeNull();
    expect(parseDay("2026-13-01")).toBeNull();
    expect(parseDay("2026-1-01")).toBeNull();
    expect(parseDay(undefined)).toBeNull();
  });

  it("parses months to their first day", () => {
    expect(parseMonth("2027-01")).toEqual(day("2027-01-01"));
    expect(parseMonth("2027-1")).toBeNull();
  });

  it("falls back to the month view for unknown values", () => {
    expect(parseView("week")).toBe("week");
    expect(parseView("agenda")).toBe("month");
    expect(parseView(undefined)).toBe("month");
  });
});

describe("week and month ranges", () => {
  it("starts weeks on Sunday, including across a year boundary", () => {
    // 2026-12-30 is a Wednesday; its week starts Sunday 2026-12-27.
    expect(dateOnly(weekStartOf(day("2026-12-30")))).toBe("2026-12-27");
    expect(keys(viewDays("week", day("2026-12-30")))).toEqual([
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02"
    ]);
  });

  it("crosses a year boundary in a week that ends in January", () => {
    expect(keys(viewDays("week", day("2027-01-01")))).toContain("2026-12-31");
  });

  it("builds a six-row month grid for a month that starts mid-week", () => {
    // December 2026 starts on a Tuesday, so the grid starts on Sunday 29 November.
    const days = viewDays("month", day("2026-12-15"));
    expect(days).toHaveLength(42);
    expect(dateOnly(days[0])).toBe("2026-11-29");
    expect(dateOnly(days.at(-1))).toBe("2027-01-09");
  });

  it("handles a leap February and a month that starts on Sunday", () => {
    // February 2028 starts on a Tuesday in a leap year.
    const feb = viewDays("month", day("2028-02-10"));
    expect(dateOnly(feb[0])).toBe("2028-01-30");
    expect(feb).toHaveLength(42);
    // March 2026 starts on Sunday, so no leading days from February.
    expect(dateOnly(viewDays("month", day("2026-03-05"))[0])).toBe(
      "2026-03-01"
    );
  });
});

describe("navigation between periods", () => {
  it("moves a month and clamps a month-end anchor", () => {
    expect(dateOnly(shiftAnchor("month", day("2027-01-31"), 1))).toBe(
      "2027-02-01"
    );
    expect(dateOnly(shiftAnchor("month", day("2027-01-01"), -1))).toBe(
      "2026-12-01"
    );
  });

  it("moves a week across month and year boundaries", () => {
    expect(dateOnly(shiftAnchor("week", day("2026-12-31"), 1))).toBe(
      "2027-01-07"
    );
    expect(dateOnly(shiftAnchor("week", day("2027-01-03"), -1))).toBe(
      "2026-12-27"
    );
  });

  it("labels weeks that span two months and two years", () => {
    expect(rangeLabel("week", day("2026-12-30"))).toBe(
      "27 Dec 2026 to 2 Jan 2027"
    );
    expect(rangeLabel("month", day("2026-12-30"))).toBe("December 2026");
  });
});

describe("Asia/Kuala_Lumpur today", () => {
  it("uses the Kuala Lumpur calendar day, not the UTC day", () => {
    // 2026-12-31T17:00Z is 2027-01-01 01:00 in Kuala Lumpur (UTC+8).
    const midnightUtc = new Date("2026-12-31T17:00:00Z");
    expect(dateOnly(todayDateOnly(midnightUtc, "Asia/Kuala_Lumpur"))).toBe(
      "2027-01-01"
    );
    // 2026-12-31T15:00Z is still 2026-12-31 23:00 in Kuala Lumpur.
    const earlier = new Date("2026-12-31T15:00:00Z");
    expect(dateOnly(todayDateOnly(earlier, "Asia/Kuala_Lumpur"))).toBe(
      "2026-12-31"
    );
  });

  it("keeps a task due on a Kuala Lumpur day on that day in the agenda", () => {
    const days = viewDays("week", day("2027-01-01"));
    const groups = agendaGroups(days, [
      { date: "2027-01-01", id: "a" },
      { date: "2026-12-31", id: "b" },
      { date: "2027-01-09", id: "outside" }
    ]);
    const withItems = groups.filter((g) => g.items.length > 0);
    expect(withItems.map((g) => g.key)).toEqual(["2026-12-31", "2027-01-01"]);
    expect(withItems[1].items.map((item) => item.id)).toEqual(["a"]);
  });
});
