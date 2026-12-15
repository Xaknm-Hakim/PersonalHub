import { describe, expect, it } from "vitest";
import type { PlanningItem } from "@/features/planning/service";
import { mergeCalendarEntries } from "@/features/calendar/workbench";

const item = (
  entity: PlanningItem["entity"],
  id: string,
  date: string,
  extra: Partial<PlanningItem> = {}
): PlanningItem => ({
  id,
  entity,
  event:
    entity === "assignment"
      ? "deadline"
      : entity === "project"
        ? "target"
        : "due",
  title: id,
  date,
  startDate: null,
  status: "todo",
  priority: "medium",
  group: "Tasks",
  href: "/x",
  closed: false,
  overdue: false,
  category: null,
  ...extra
});
const planned = (
  id: string,
  startDate: string,
  dueDate: string | null = null
) => ({
  id,
  title: id,
  status: "todo",
  priority: "medium",
  startDate,
  dueDate
});

describe("mergeCalendarEntries", () => {
  it("keeps planned work, deadlines and project targets as separate kinds", () => {
    const entries = mergeCalendarEntries({
      items: [
        item("task", "t1", "2026-12-10"),
        item("assignment", "a1", "2026-12-10"),
        item("project", "p1:target", "2026-12-10")
      ],
      planned: [planned("t2", "2026-12-10")]
    });
    expect(entries.map((e) => [e.kind, e.entity, e.inspectId])).toEqual([
      ["planned", "task", "t2"],
      ["deadline", "assignment", "a1"],
      ["deadline", "task", "t1"],
      ["target", "project", "p1"]
    ]);
  });

  it("shows a task once when planned and due on the same day", () => {
    const entries = mergeCalendarEntries({
      items: [item("task", "t1", "2026-12-10")],
      planned: [planned("t1", "2026-12-10", "2026-12-10")]
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "deadline", alsoPlanned: true });
  });

  it("shows a task on both days when planned and due on different days", () => {
    const entries = mergeCalendarEntries({
      items: [item("task", "t1", "2026-12-12")],
      planned: [planned("t1", "2026-12-09", "2026-12-12")]
    });
    expect(entries.map((e) => [e.date, e.kind, e.alsoPlanned])).toEqual([
      ["2026-12-09", "planned", false],
      ["2026-12-12", "deadline", false]
    ]);
  });

  it("includes planned tasks that have no deadline", () => {
    const entries = mergeCalendarEntries({
      items: [],
      planned: [planned("solo", "2027-01-01")]
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "planned", date: "2027-01-01" });
  });

  it("keeps a project completion as its own kind and applies type and status filters", () => {
    const entries = mergeCalendarEntries({
      items: [
        item("project", "p1:completed", "2026-12-02", { event: "completed" }),
        item("task", "t1", "2026-12-02", { status: "doing" })
      ],
      planned: [planned("t2", "2026-12-02")],
      filters: { type: "task", status: "doing" }
    });
    expect(entries.map((e) => e.inspectId)).toEqual(["t1"]);
    const all = mergeCalendarEntries({
      items: [
        item("project", "p1:completed", "2026-12-02", { event: "completed" })
      ],
      planned: []
    });
    expect(all[0].kind).toBe("completed");
  });

  it("flags overdue deadlines without changing their kind", () => {
    const [entry] = mergeCalendarEntries({
      items: [item("task", "t1", "2026-11-30", { overdue: true })],
      planned: []
    });
    expect(entry).toMatchObject({ kind: "deadline", overdue: true });
  });
});
