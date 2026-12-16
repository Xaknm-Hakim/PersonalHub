/**
 * Daily prayer tracker rules. Pure functions only: no database, no clock, no
 * file access, so every rule can be unit tested.
 *
 * Malaysia has no daylight saving time, so local times use a fixed +08:00
 * offset. A prayer's window opens at its adhan and closes at the next prayer's
 * adhan. Isyak therefore closes at the next day's Subuh, and the logical day
 * starts at Subuh, not at midnight.
 */

export const prayerKeys = [
  "subuh",
  "zohor",
  "asar",
  "maghrib",
  "isyak"
] as const;
export type PrayerKey = (typeof prayerKeys)[number];

export const prayerLabels: Record<PrayerKey, string> = {
  subuh: "Subuh",
  zohor: "Zohor",
  asar: "Asar",
  maghrib: "Maghrib",
  isyak: "Isyak"
};

export const malaysiaOffset = "+08:00";

/** Adhan times for one day, as "HH:MM" in Malaysian local time. */
export type DayTimes = Record<PrayerKey, string>;

/** Keyed by "YYYY-MM-DD". Missing days mean the timetable does not cover them. */
export type Timetable = ReadonlyMap<string, DayTimes>;

export type WindowState = "upcoming" | "open" | "closed" | "unknown";

export type PrayerStatus = "open" | "done" | "debt" | "made_up";

export type PrayerRecordFields = {
  completedAt: Date | null;
  debtAt: Date | null;
  madeUpAt: Date | null;
};

export function isDayKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function isPrayerKey(value: unknown): value is PrayerKey {
  return (
    typeof value === "string" &&
    (prayerKeys as readonly string[]).includes(value)
  );
}

export function addDays(dayKey: string, days: number): string {
  const date = new Date(`${dayKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The Malaysian calendar day for an instant. */
export function malaysianDayKey(now: Date): string {
  return new Date(now.getTime() + 8 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

export function adhanInstant(
  dayKey: string,
  prayer: PrayerKey,
  timetable: Timetable
): Date | null {
  const times = timetable.get(dayKey);
  if (!times) return null;
  return new Date(`${dayKey}T${times[prayer]}:00${malaysiaOffset}`);
}

/** The prayer that ends a window, and how many days after the window's day it falls. */
export function closingPrayer(prayer: PrayerKey): {
  prayer: PrayerKey;
  dayOffset: 0 | 1;
} {
  switch (prayer) {
    case "subuh":
      return { prayer: "zohor", dayOffset: 0 };
    case "zohor":
      return { prayer: "asar", dayOffset: 0 };
    case "asar":
      return { prayer: "maghrib", dayOffset: 0 };
    case "maghrib":
      return { prayer: "isyak", dayOffset: 0 };
    case "isyak":
      return { prayer: "subuh", dayOffset: 1 };
  }
}

export function windowCloses(
  dayKey: string,
  prayer: PrayerKey,
  timetable: Timetable
): Date | null {
  const next = closingPrayer(prayer);
  return adhanInstant(addDays(dayKey, next.dayOffset), next.prayer, timetable);
}

export function windowState(
  dayKey: string,
  prayer: PrayerKey,
  now: Date,
  timetable: Timetable
): WindowState {
  const opens = adhanInstant(dayKey, prayer, timetable);
  const closes = windowCloses(dayKey, prayer, timetable);
  // Without both edges the window is unknown. Unknown never creates debt.
  if (!opens || !closes) return "unknown";
  if (now < opens) return "upcoming";
  if (now < closes) return "open";
  return "closed";
}

/**
 * The day the tracker shows. Before today's Subuh the previous day is still
 * running, so Isyak of yesterday stays open past midnight. Without a Subuh
 * time for today, the Malaysian calendar day is used.
 */
export function activeDayKey(now: Date, timetable: Timetable): string {
  const today = malaysianDayKey(now);
  const subuh = adhanInstant(today, "subuh", timetable);
  if (subuh && now < subuh) return addDays(today, -1);
  return today;
}

export function statusOf(
  record: PrayerRecordFields | null | undefined
): PrayerStatus {
  if (record?.completedAt) return "done";
  if (record?.madeUpAt) return "made_up";
  if (record?.debtAt) return "debt";
  return "open";
}

/** A tick is allowed only while the window is open. */
export function canTick(state: WindowState): boolean {
  return state === "open";
}

/** An untick is allowed only while the window is open, so the rule cannot be gamed afterwards. */
export function canUntick(state: WindowState): boolean {
  return state === "open";
}

export type ExistingRecord = PrayerRecordFields & {
  date: string;
  prayer: PrayerKey;
};

export type DebtToCreate = { date: string; prayer: PrayerKey; closedAt: Date };

/**
 * Windows that have closed with no tick and no debt yet. Each becomes one debt
 * row dated to the day of its prayer. Days from `fromDay` through `throughDay`
 * are checked, and a window with no timetable is skipped.
 */
export function debtToCreate(input: {
  fromDay: string;
  throughDay: string;
  now: Date;
  timetable: Timetable;
  existing: readonly ExistingRecord[];
}): DebtToCreate[] {
  const known = new Map(
    input.existing.map((row) => [`${row.date}|${row.prayer}`, row] as const)
  );
  const result: DebtToCreate[] = [];
  for (
    let day = input.fromDay;
    day <= input.throughDay;
    day = addDays(day, 1)
  ) {
    for (const prayer of prayerKeys) {
      const closes = windowCloses(day, prayer, input.timetable);
      if (!closes || closes > input.now) continue;
      const row = known.get(`${day}|${prayer}`);
      if (row && (row.completedAt || row.debtAt)) continue;
      result.push({ date: day, prayer, closedAt: closes });
    }
  }
  return result;
}

/** Parses "HH:MM" to minutes after midnight, or null when invalid. */
export function parseClock(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}
