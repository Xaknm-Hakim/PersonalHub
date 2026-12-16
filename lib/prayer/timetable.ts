import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  isDayKey,
  parseClock,
  prayerKeys,
  type DayTimes,
  type Timetable
} from "@/lib/prayer/prayers";

/**
 * Timetable files live in lib/prayer/timetables as <ZONE>-<year>.csv, for
 * example SGR01-2026.csv. Columns: date,subuh,zohor,asar,maghrib,isyak. Dates are
 * YYYY-MM-DD and times are 24-hour HH:MM in Malaysian local time. The owner
 * supplies these files. The app never calls an external service for times.
 */
export const timetableDirectory = path.join(
  process.cwd(),
  "lib/prayer/timetables"
);

const zonePattern = /^[A-Z]{3}\d{2}$/;

export function prayerZone(
  environment: Record<string, string | undefined> = process.env
): string {
  const zone = environment.PERSONALHUB_PRAYER_ZONE || "SGR01";
  return zonePattern.test(zone) ? zone : "SGR01";
}

/** Parses one timetable file. Throws with the line number on any malformed row. */
export function parseTimetableCsv(text: string): Timetable {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  if (lines.length === 0) throw new Error("Timetable file is empty.");
  const header = lines[0].split(",").map((cell) => cell.trim().toLowerCase());
  const expected = ["date", ...prayerKeys];
  if (
    expected.some((name, index) => header[index] !== name) ||
    header.length !== expected.length
  ) {
    throw new Error(
      "Timetable header must be: date,subuh,zohor,asar,maghrib,isyak"
    );
  }
  const table = new Map<string, DayTimes>();
  lines.slice(1).forEach((line, index) => {
    const cells = line.split(",").map((cell) => cell.trim());
    const where = `line ${index + 2}`;
    if (cells.length !== expected.length)
      throw new Error(`${where}: expected 6 columns.`);
    const [date, ...times] = cells;
    if (!isDayKey(date)) throw new Error(`${where}: date must be YYYY-MM-DD.`);
    if (table.has(date)) throw new Error(`${where}: duplicate date ${date}.`);
    times.forEach((time) => {
      if (parseClock(time) === null)
        throw new Error(`${where}: invalid time "${time}".`);
    });
    const day = Object.fromEntries(
      prayerKeys.map((key, i) => [key, times[i]])
    ) as DayTimes;
    table.set(date, day);
  });
  return table;
}

const cache = new Map<string, Timetable>();

/**
 * Every timetable file for the zone, merged. A file that cannot be read or
 * parsed is reported and treated as missing, so no debt is created from it.
 */
export function loadTimetable(zone = prayerZone()): Timetable {
  const cached = cache.get(zone);
  if (cached) return cached;
  const merged = new Map<string, DayTimes>();
  if (existsSync(timetableDirectory)) {
    for (const file of readdirSync(timetableDirectory)) {
      if (!file.startsWith(`${zone}-`) || !file.endsWith(".csv")) continue;
      try {
        for (const [date, times] of parseTimetableCsv(
          readFileSync(path.join(timetableDirectory, file), "utf8")
        )) {
          merged.set(date, times);
        }
      } catch (error) {
        console.error(
          `Prayer timetable ${file} was skipped: ${(error as Error).message}`
        );
      }
    }
  }
  cache.set(zone, merged);
  return merged;
}
