import { describe, expect, it } from "vitest";
import {
  activeDayKey,
  canTick,
  canUntick,
  debtToCreate,
  statusOf,
  windowCloses,
  windowState,
  type DayTimes,
  type Timetable
} from "@/lib/prayer/prayers";
import { parseTimetableCsv } from "@/lib/prayer/timetable";

const day: DayTimes = {
  subuh: "05:50",
  zohor: "13:20",
  asar: "16:40",
  maghrib: "19:30",
  isyak: "20:45"
};
const timetable: Timetable = new Map([
  ["2026-12-17", day],
  [
    "2026-12-18",
    {
      subuh: "05:51",
      zohor: "13:20",
      asar: "16:40",
      maghrib: "19:30",
      isyak: "20:45"
    }
  ]
]);
const at = (text: string) => new Date(`${text}:00+08:00`);

describe("window edges", () => {
  it("opens at adhan and closes at the next prayer's adhan", () => {
    expect(
      windowState("2026-12-17", "zohor", at("2026-12-17T13:19"), timetable)
    ).toBe("upcoming");
    expect(
      windowState("2026-12-17", "zohor", at("2026-12-17T13:20"), timetable)
    ).toBe("open");
    expect(
      windowState("2026-12-17", "zohor", at("2026-12-17T16:39"), timetable)
    ).toBe("open");
    expect(
      windowState("2026-12-17", "zohor", at("2026-12-17T16:40"), timetable)
    ).toBe("closed");
  });

  it("Subuh closes at Zohor on the same day", () => {
    expect(windowCloses("2026-12-17", "subuh", timetable)?.toISOString()).toBe(
      at("2026-12-17T13:20").toISOString()
    );
  });

  it("Isyak runs past midnight and closes at the next day's Subuh", () => {
    expect(
      windowState("2026-12-17", "isyak", at("2026-12-17T23:59"), timetable)
    ).toBe("open");
    expect(
      windowState("2026-12-17", "isyak", at("2026-12-18T05:50"), timetable)
    ).toBe("open");
    expect(
      windowState("2026-12-17", "isyak", at("2026-12-18T05:51"), timetable)
    ).toBe("closed");
  });

  it("is unknown when the timetable does not cover the day or the next close", () => {
    expect(
      windowState("2026-12-20", "asar", at("2026-12-20T17:00"), timetable)
    ).toBe("unknown");
    // Isyak on the last covered day needs the next day's Subuh.
    const short: Timetable = new Map([["2026-12-17", day]]);
    expect(
      windowState("2026-12-17", "isyak", at("2026-12-18T06:00"), short)
    ).toBe("unknown");
  });

  it("is upcoming before adhan", () => {
    expect(
      windowState("2026-12-17", "asar", at("2026-12-17T10:00"), timetable)
    ).toBe("upcoming");
  });
});

describe("logical day", () => {
  it("keeps yesterday's Isyak running until today's Subuh", () => {
    expect(activeDayKey(at("2026-12-18T02:00"), timetable)).toBe("2026-12-17");
    expect(activeDayKey(at("2026-12-18T05:50"), timetable)).toBe("2026-12-17");
    expect(activeDayKey(at("2026-12-18T05:51"), timetable)).toBe("2026-12-18");
    expect(activeDayKey(at("2026-12-17T23:30"), timetable)).toBe("2026-12-17");
  });
});

describe("tick rules", () => {
  it("ticks and unticks only while the window is open", () => {
    expect(canTick("open")).toBe(true);
    expect(canTick("upcoming")).toBe(false);
    expect(canTick("closed")).toBe(false);
    expect(canUntick("open")).toBe(true);
    expect(canUntick("closed")).toBe(false);
  });

  it("derives status, with made up taking precedence over debt", () => {
    expect(statusOf(null)).toBe("open");
    expect(
      statusOf({ completedAt: new Date(), debtAt: null, madeUpAt: null })
    ).toBe("done");
    expect(
      statusOf({ completedAt: null, debtAt: new Date(), madeUpAt: null })
    ).toBe("debt");
    expect(
      statusOf({ completedAt: null, debtAt: new Date(), madeUpAt: new Date() })
    ).toBe("made_up");
  });
});

describe("debt creation", () => {
  const base = { timetable, existing: [] as never[] };

  it("creates one debt per closed, unticked window, dated to its own day", () => {
    const created = debtToCreate({
      ...base,
      fromDay: "2026-12-17",
      throughDay: "2026-12-18",
      now: at("2026-12-18T06:00")
    });
    expect(created.map((c) => `${c.date} ${c.prayer}`)).toEqual([
      "2026-12-17 subuh",
      "2026-12-17 zohor",
      "2026-12-17 asar",
      "2026-12-17 maghrib",
      "2026-12-17 isyak"
    ]);
  });

  it("never creates debt for a window that is still open", () => {
    const created = debtToCreate({
      ...base,
      fromDay: "2026-12-17",
      throughDay: "2026-12-17",
      now: at("2026-12-17T14:00")
    });
    expect(created.map((c) => c.prayer)).toEqual(["subuh"]);
  });

  it("skips ticked prayers and prayers already in debt", () => {
    const created = debtToCreate({
      ...base,
      fromDay: "2026-12-17",
      throughDay: "2026-12-17",
      now: at("2026-12-18T06:00"),
      existing: [
        {
          date: "2026-12-17",
          prayer: "subuh",
          completedAt: new Date(),
          debtAt: null,
          madeUpAt: null
        },
        {
          date: "2026-12-17",
          prayer: "zohor",
          completedAt: null,
          debtAt: new Date(),
          madeUpAt: null
        }
      ]
    });
    expect(created.map((c) => c.prayer)).not.toContain("subuh");
    expect(created.map((c) => c.prayer)).not.toContain("zohor");
    expect(created).toHaveLength(3);
  });

  it("creates nothing without a timetable", () => {
    expect(
      debtToCreate({
        fromDay: "2026-12-01",
        throughDay: "2026-12-05",
        now: at("2026-12-10T00:00"),
        timetable: new Map(),
        existing: []
      })
    ).toEqual([]);
  });
});

describe("timetable CSV", () => {
  const header = "date,subuh,zohor,asar,maghrib,isyak";

  it("parses a valid file", () => {
    const table = parseTimetableCsv(
      `${header}\n2026-12-17,05:50,13:20,16:40,19:30,20:45\n`
    );
    expect(table.get("2026-12-17")?.isyak).toBe("20:45");
  });

  it("rejects a wrong header, bad date, bad time and duplicates", () => {
    expect(() => parseTimetableCsv("day,subuh\n")).toThrow(/header/);
    expect(() =>
      parseTimetableCsv(`${header}\n17/12/2026,05:50,13:20,16:40,19:30,20:45`)
    ).toThrow(/date/);
    expect(() =>
      parseTimetableCsv(`${header}\n2026-12-17,5:50,13:20,16:40,19:30,20:45`)
    ).toThrow(/invalid time/);
    expect(() =>
      parseTimetableCsv(
        `${header}\n2026-12-17,05:50,13:20,16:40,19:30,20:45\n2026-12-17,05:50,13:20,16:40,19:30,20:45`
      )
    ).toThrow(/duplicate/);
  });
});
