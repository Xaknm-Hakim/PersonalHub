import { describe, expect, it } from "vitest";
import type { PlanningItem } from "@/features/planning/service";
import { buildTodaySections } from "@/features/planning/today-sections";

const item = (
  entity: PlanningItem["entity"],
  id: string,
  date: string,
  extra: Partial<PlanningItem> = {}
): PlanningItem => ({
  id,
  entity,
  event: entity === "assignment" ? "deadline" : "due",
  title: id,
  date,
  startDate: null,
  status: "todo",
  priority: "medium",
  group: entity === "assignment" ? "Assignments" : "Tasks",
  href: `/x?edit=${id}`,
  closed: false,
  overdue: false,
  category: null,
  ...extra
});
const row = (id: string, placement: "due" | "planned") => ({
  id,
  title: id,
  status: "todo",
  priority: "medium",
  startDate: placement === "planned" ? "2026-12-07" : null,
  dueDate: placement === "due" ? "2026-12-07" : "2026-12-01",
  placement
});

describe("buildTodaySections", () => {
  it("lists each entity once across sections", () => {
    const s = buildTodaySections({
      todayRows: [row("a", "due"), row("b", "planned")],
      today: [
        item("task", "a", "2026-12-07"),
        item("assignment", "x", "2026-12-07")
      ],
      overdue: [
        item("task", "b", "2026-12-01"),
        item("task", "c", "2026-12-02"),
        item("assignment", "y", "2026-12-03")
      ],
      comingSoon: [
        item("task", "b", "2026-12-09"),
        item("task", "d", "2026-12-09")
      ]
    });
    expect(s.planned.map((r) => r.id)).toEqual(["b"]);
    expect(s.due.map((r) => r.id)).toEqual(["a"]);
    expect(s.overdue.map((r) => r.id)).toEqual(["c"]);
    expect(s.assignments.map((r) => r.id)).toEqual(["x", "y"]);
    expect(s.upcoming.map((r) => r.id)).toEqual(["d"]);
    const keys = Object.values(s)
      .flat()
      .map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("keeps planned date and deadline separate", () => {
    const s = buildTodaySections({
      todayRows: [row("b", "planned")],
      today: [],
      overdue: [],
      comingSoon: []
    });
    expect(s.planned[0]).toMatchObject({
      planned: "2026-12-07",
      deadline: "2026-12-01"
    });
  });
});
