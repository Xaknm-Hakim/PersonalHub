import { addDays, addMonths, dateOnly } from "@/lib/domain/dates";

/**
 * Calendar view helpers. Every day is a UTC-midnight date-only value, so
 * month, year and time-zone arithmetic never shifts a planning day. "Today"
 * comes from todayDateOnly, which uses Asia/Kuala_Lumpur unless configured.
 */

export type CalendarView = "week" | "month";

const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;

export function parseView(value: unknown): CalendarView {
  return value === "week" ? "week" : "month";
}

/** Parses YYYY-MM-DD into a UTC-midnight day, or null for anything that is not a real date. */
export function parseDay(value: unknown): Date | null {
  if (typeof value !== "string" || !dateOnlyPattern.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

/** Parses YYYY-MM into the first day of that month. */
export function parseMonth(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}$/.test(value)) return null;
  return parseDay(`${value}-01`);
}

export function monthStartOf(day: Date): Date {
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1));
}

/** Sunday on or before the day; weeks start on Sunday, as the existing grid does. */
export function weekStartOf(day: Date): Date {
  return addDays(day, -day.getUTCDay());
}

/** The days a view shows: seven for a week, a six-row grid for a month. */
export function viewDays(view: CalendarView, anchor: Date): Date[] {
  if (view === "week") {
    const start = weekStartOf(anchor);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }
  const start = weekStartOf(monthStartOf(anchor));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** Moves the anchor one week or one month, clamping month-end days. */
export function shiftAnchor(
  view: CalendarView,
  anchor: Date,
  direction: 1 | -1
): Date {
  if (view === "week") return addDays(anchor, 7 * direction);
  return addMonths(monthStartOf(anchor), direction);
}

export function rangeLabel(view: CalendarView, anchor: Date): string {
  if (view === "week") {
    const days = viewDays("week", anchor);
    const first = days[0];
    const last = days[6];
    const fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC",
      day: "numeric",
      month: "short",
      year: "numeric"
    });
    return `${fmt.format(first)} to ${fmt.format(last)}`;
  }
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    month: "long",
    year: "numeric"
  }).format(anchor);
}

export type AgendaEntry = { date: string | null };

/**
 * Days the mobile agenda lists: every day of a week, or every day of the
 * anchor's month (leading and trailing days from the grid are left out).
 */
export function agendaDays(view: CalendarView, anchor: Date): Date[] {
  const days = viewDays(view, anchor);
  if (view === "week") return days;
  const month = anchor.getUTCMonth();
  return days.filter((day) => day.getUTCMonth() === month);
}

/**
 * Groups entries by day for the mobile agenda. Every given day is kept, even
 * when empty, so each day can still offer task capture.
 */
export function agendaGroups<T extends AgendaEntry>(
  days: Date[],
  entries: T[]
): { day: Date; key: string; items: T[] }[] {
  return days.map((day) => {
    const key = dateOnly(day)!;
    return { day, key, items: entries.filter((entry) => entry.date === key) };
  });
}

export function isSameDay(a: Date, b: Date): boolean {
  return dateOnly(a) === dateOnly(b);
}
