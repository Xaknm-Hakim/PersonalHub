import { describe, expect, it } from "vitest";
import {
  closedHref,
  formatDayLong,
  formatDayShort,
  inspectHref,
  isDayKey,
  newTaskHref,
  patchHref,
  shiftDayKey
} from "@/lib/workbench-context";
import { safeInspectorReturn } from "@/lib/workbench-inspector";

describe("patchHref", () => {
  it("keeps current parameters and applies the patch", () => {
    expect(
      patchHref(
        "/planning",
        { date: "2026-12-08", q: "lab" },
        { date: "2026-12-09" }
      )
    ).toBe("/planning?q=lab&date=2026-12-09");
  });
  it("removes parameters set to null and drops empty ones", () => {
    expect(
      patchHref(
        "/planning",
        { date: "2026-12-08", q: "", edit: "x" },
        { edit: null }
      )
    ).toBe("/planning?date=2026-12-08");
    expect(patchHref("/planning", {}, {})).toBe("/planning");
  });
  it("accepts URLSearchParams and array values", () => {
    expect(
      patchHref("/calendar", new URLSearchParams("view=week"), {
        date: "2026-12-08"
      })
    ).toBe("/calendar?view=week&date=2026-12-08");
    expect(patchHref("/calendar", { view: ["month", "week"] }, {})).toBe(
      "/calendar?view=month"
    );
  });
});

describe("inspector links keep the workspace context", () => {
  const context = { view: "week", date: "2026-12-08", type: "task" };
  it("opens an item without losing date, view or filters", () => {
    expect(inspectHref("/calendar", context, "abc")).toBe(
      "/calendar?view=week&date=2026-12-08&type=task&edit=abc"
    );
  });
  it("replaces a previous selection and prefill when opening another item", () => {
    expect(
      inspectHref(
        "/calendar",
        { ...context, edit: "old", new: "1", due: "2026-12-01" },
        "abc"
      )
    ).toBe("/calendar?view=week&date=2026-12-08&type=task&edit=abc");
  });
  it("closes the inspector and clears prefill, keeping the rest", () => {
    expect(
      closedHref("/calendar", { ...context, edit: "abc", due: "2026-12-01" })
    ).toBe("/calendar?view=week&date=2026-12-08&type=task");
  });
  it("opens a new task prefilled with the chosen day", () => {
    expect(newTaskHref("/calendar", context, { due: "2026-12-09" })).toBe(
      "/calendar?view=week&date=2026-12-08&type=task&new=1&due=2026-12-09"
    );
    expect(newTaskHref("/planning", {}, { start: "2026-12-09" })).toBe(
      "/planning?new=1&start=2026-12-09"
    );
  });
});

describe("day keys", () => {
  it("recognizes only real days", () => {
    expect(isDayKey("2028-02-29")).toBe(true);
    expect(isDayKey("2027-02-29")).toBe(false);
    expect(isDayKey("2026-13-01")).toBe(false);
    expect(isDayKey("2026-1-1")).toBe(false);
    expect(isDayKey(undefined)).toBe(false);
  });
  it("shifts across month and year boundaries", () => {
    expect(shiftDayKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDayKey("2027-01-01", -1)).toBe("2026-12-31");
    expect(shiftDayKey("2028-02-28", 1)).toBe("2028-02-29");
    expect(shiftDayKey("2026-12-08", 0)).toBe("2026-12-08");
  });
  it("formats days in UTC, independent of the viewer's zone", () => {
    expect(formatDayShort("2026-12-08")).toBe("Tue 8 Dec");
    expect(formatDayLong("2027-01-01")).toBe("Friday 1 January 2027");
  });
});

describe("safeInspectorReturn", () => {
  it("allows the module and other Workbench workspaces", () => {
    expect(safeInspectorReturn("/projects?edit=a", "/projects")).toBe(
      "/projects?edit=a"
    );
    expect(safeInspectorReturn("/planning?date=2026-12-08", "/projects")).toBe(
      "/planning?date=2026-12-08"
    );
    expect(safeInspectorReturn("/calendar?view=week", "/tasks")).toBe(
      "/calendar?view=week"
    );
    expect(safeInspectorReturn("/", "/tasks")).toBe("/");
  });
  it("falls back to the module for anything else", () => {
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/settings",
      "/planningx",
      "/planning?x=1#frag",
      "/calendar?x= 1",
      "",
      null,
      undefined
    ])
      expect(safeInspectorReturn(bad, "/tasks")).toBe("/tasks");
  });
});
