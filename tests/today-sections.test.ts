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

  it("adds start-date-only tasks planned within the upcoming window", () => {
    const planned = (
      id: string,
      startDate: string,
      dueDate: string | null
    ) => ({
      id,
      title: id,
      status: "todo",
      priority: "medium",
      startDate,
      dueDate,
      placement: "planned" as const
    });
    const s = buildTodaySections({
      todayRows: [],
      today: [],
      overdue: [],
      comingSoon: [item("task", "due-soon", "2026-12-10")],
      upcomingPlanned: [
        planned("start-only", "2026-12-09", null),
        planned("start-and-later-deadline", "2026-12-11", "2026-12-30"),
        planned("also-due", "2026-12-08", "2026-12-10")
      ]
    });
    expect(s.upcoming.map((r) => r.id)).toEqual([
      "also-due",
      "start-only",
      "due-soon",
      "start-and-later-deadline"
    ]);
    const startOnly = s.upcoming.find((r) => r.id === "start-only")!;
    expect(startOnly.planned).toBe("2026-12-09");
    expect(startOnly.deadline).toBeNull();
  });

  it("lists a task once when it is both planned and due within the window", () => {
    const s = buildTodaySections({
      todayRows: [],
      today: [],
      overdue: [],
      comingSoon: [
        item("task", "t", "2026-12-10", { startDate: "2026-12-08" })
      ],
      upcomingPlanned: [
        {
          id: "t",
          title: "t",
          status: "todo",
          priority: "medium",
          startDate: "2026-12-08",
          dueDate: "2026-12-10",
          placement: "planned"
        }
      ]
    });
    expect(s.upcoming.map((r) => r.id)).toEqual(["t"]);
    expect(s.upcoming[0].planned).toBe("2026-12-08");
    expect(s.upcoming[0].deadline).toBe("2026-12-10");
  });

  it("keeps today's planned task out of upcoming and sorts upcoming by its first date", () => {
    const s = buildTodaySections({
      todayRows: [row("now", "planned")],
      today: [],
      overdue: [],
      comingSoon: [item("task", "b", "2026-12-12")],
      upcomingPlanned: [
        {
          id: "now",
          title: "now",
          status: "todo",
          priority: "medium",
          startDate: "2026-12-07",
          dueDate: null,
          placement: "planned"
        },
        {
          id: "a",
          title: "a",
          status: "todo",
          priority: "medium",
          startDate: "2026-12-09",
          dueDate: null,
          placement: "planned"
        }
      ]
    });
    expect(s.planned.map((r) => r.id)).toEqual(["now"]);
    expect(s.upcoming.map((r) => r.id)).toEqual(["a", "b"]);
  });
});
