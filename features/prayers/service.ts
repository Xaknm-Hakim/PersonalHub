import { prisma } from "@/lib/prisma";
import {
  activeDayKey,
  canTick,
  canUntick,
  debtToCreate,
  isDayKey,
  prayerKeys,
  statusOf,
  windowState,
  type PrayerKey,
  type PrayerStatus,
  type Timetable,
  type WindowState
} from "@/lib/prayer/prayers";
import { loadTimetable, prayerZone } from "@/lib/prayer/timetable";

export class PrayerError extends Error {}

/** Debt starts from this Malaysian day. Unset means no debt is created at all. */
export function trackingStartDay(
  environment: Record<string, string | undefined> = process.env
): string | null {
  const value = environment.PERSONALHUB_PRAYER_TRACKING_START;
  return isDayKey(value) ? value : null;
}

const utcDay = (dayKey: string) => new Date(`${dayKey}T00:00:00Z`);
const dayKeyOf = (value: Date) => value.toISOString().slice(0, 10);

/**
 * Creates debt rows for windows that have closed unticked, from the tracking
 * start through the active day. Idempotent, so it is safe on every page load,
 * and days missed while the app was closed are recorded with their own dates.
 */
export async function settleDebt(
  now: Date,
  timetable: Timetable,
  throughDay: string
) {
  const fromDay = trackingStartDay();
  if (!fromDay || fromDay > throughDay) return 0;
  const rows = await prisma.prayerRecord.findMany({
    where: { date: { gte: utcDay(fromDay), lte: utcDay(throughDay) } },
    select: {
      date: true,
      prayer: true,
      completedAt: true,
      debtAt: true,
      madeUpAt: true
    }
  });
  const missing = debtToCreate({
    fromDay,
    throughDay,
    now,
    timetable,
    existing: rows.map((row) => ({
      date: dayKeyOf(row.date),
      prayer: row.prayer as PrayerKey,
      completedAt: row.completedAt,
      debtAt: row.debtAt,
      madeUpAt: row.madeUpAt
    }))
  });
  if (missing.length === 0) return 0;
  // skipDuplicates protects any row written by a concurrent request.
  const created = await prisma.prayerRecord.createMany({
    data: missing.map((item) => ({
      date: utcDay(item.date),
      prayer: item.prayer,
      debtAt: item.closedAt
    })),
    skipDuplicates: true
  });
  return created.count;
}

export type PrayerSlot = {
  prayer: PrayerKey;
  state: WindowState;
  status: PrayerStatus;
};

export type DebtRow = {
  id: string;
  date: string;
  prayer: PrayerKey;
  closedAt: Date;
};

/** The Self page: the active day's five prayers and every open debt. */
export async function loadSelf(now = new Date()) {
  const zone = prayerZone();
  const timetable = safeTimetable(zone);
  const day = activeDayKey(now, timetable);
  await settleDebt(now, timetable, day);
  const [dayRows, debtRows] = await Promise.all([
    prisma.prayerRecord.findMany({ where: { date: utcDay(day) } }),
    prisma.prayerRecord.findMany({
      where: { debtAt: { not: null }, madeUpAt: null, completedAt: null },
      orderBy: [{ date: "asc" }, { id: "asc" }]
    })
  ]);
  const byPrayer = new Map(dayRows.map((row) => [row.prayer, row] as const));
  const slots: PrayerSlot[] = prayerKeys.map((prayer) => ({
    prayer,
    state: windowState(day, prayer, now, timetable),
    status: statusOf(byPrayer.get(prayer))
  }));
  const debts: DebtRow[] = debtRows.map((row) => ({
    id: row.id,
    date: dayKeyOf(row.date),
    prayer: row.prayer as PrayerKey,
    closedAt: row.debtAt!
  }));
  return {
    day,
    slots,
    debts,
    trackingOn: trackingStartDay() !== null,
    timetableCovers: timetable.has(day),
    zone
  };
}

/** Per-day summaries for the Calendar. Days with no rows are absent. */
export async function loadPrayerSummaries(
  fromDay: string,
  throughDay: string,
  now = new Date()
) {
  const timetable = safeTimetable(prayerZone());
  const active = activeDayKey(now, timetable);
  await settleDebt(now, timetable, active < throughDay ? active : throughDay);
  const rows = await prisma.prayerRecord.findMany({
    where: { date: { gte: utcDay(fromDay), lte: utcDay(throughDay) } }
  });
  const byDay = new Map<
    string,
    {
      done: number;
      debt: number;
      madeUp: number;
      prayers: Record<string, PrayerStatus>;
    }
  >();
  for (const row of rows) {
    const key = dayKeyOf(row.date);
    const entry = byDay.get(key) ?? {
      done: 0,
      debt: 0,
      madeUp: 0,
      prayers: {}
    };
    const status = statusOf(row);
    entry.prayers[row.prayer] = status;
    if (status === "done") entry.done += 1;
    if (status === "debt") entry.debt += 1;
    if (status === "made_up") entry.madeUp += 1;
    byDay.set(key, entry);
  }
  return byDay;
}

export async function setPrayerDone(
  dayKey: string,
  prayer: PrayerKey,
  done: boolean,
  now = new Date()
) {
  if (!isDayKey(dayKey)) throw new PrayerError("That day is not valid.");
  const timetable = safeTimetable(prayerZone());
  const state = windowState(dayKey, prayer, now, timetable);
  if (done) {
    if (!canTick(state)) {
      throw new PrayerError(
        state === "upcoming"
          ? "This prayer has not started yet."
          : "This prayer's window has closed. Use Debt to make it up."
      );
    }
    await prisma.prayerRecord.upsert({
      where: { date_prayer: { date: utcDay(dayKey), prayer } },
      create: { date: utcDay(dayKey), prayer, completedAt: now },
      update: { completedAt: now }
    });
    return;
  }
  if (!canUntick(state))
    throw new PrayerError("Only an open prayer can be unticked.");
  // Only plain ticks are removed. A row that carries debt is never deleted here.
  await prisma.prayerRecord.deleteMany({
    where: { date: utcDay(dayKey), prayer, debtAt: null, madeUpAt: null }
  });
}

export async function makeUpDebt(id: string, now = new Date()) {
  if (!id || id.length > 64) throw new PrayerError("That debt is not valid.");
  const result = await prisma.prayerRecord.updateMany({
    where: { id, debtAt: { not: null }, madeUpAt: null },
    data: { madeUpAt: now }
  });
  if (result.count === 0)
    throw new PrayerError("That debt is already made up.");
}

function safeTimetable(zone: string): Timetable {
  try {
    return loadTimetable(zone);
  } catch (error) {
    // Fail closed: with no timetable no window closes, so no debt is created.
    console.error("Prayer timetable could not be loaded", error);
    return new Map();
  }
}
