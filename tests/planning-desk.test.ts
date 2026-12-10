import { describe, expect, it } from "vitest";
import {
  buildDesk,
  checkAssignmentPlan,
  checkPlan,
  compareBacklog,
  weekStrip,
  type DeskTask
} from "@/features/planning/desk";

const task = (id: string, extra: Partial<DeskTask> = {}): DeskTask => ({
  id,
  title: id,
  status: "todo",
  priority: "medium",
  startDate: null,
  dueDate: null,
  projectTitle: null,
  ...extra
});
const DAY = "2026-12-08";
const TODAY = "2026-12-07";

describe("buildDesk", () => {
  it("puts open tasks with no start date in the backlog, with or without a deadline", () => {
    const desk = buildDesk({
      day: DAY,
      today: TODAY,
      backlog: [
        task("undated"),
        task("deadline-only", { dueDate: "2026-12-20" }),
        task("planned-elsewhere", { startDate: "2026-12-09" }),
        task("closed", { status: "done" })
      ],
      planned: [],
      due: []
    });
    expect(desk.backlog.map((t) => t.id)).toEqual(["deadline-only", "undated"]);
  });

  it("orders the backlog overdue first, then by nearest deadline, then undated last", () => {
    const desk = buildDesk({
      day: DAY,
      today: TODAY,
      backlog: [
        task("undated-urgent", { priority: "urgent" }),
        task("later", { dueDate: "2026-12-30" }),
        task("overdue", { dueDate: "2026-12-01" }),
        task("soon", { dueDate: "2026-12-10" })
      ],
      planned: [],
      due: []
    });
    expect(desk.backlog.map((t) => t.id)).toEqual([
      "overdue",
      "soon",
      "later",
      "undated-urgent"
    ]);
    expect(desk.backlog[0].overdue).toBe(true);
    expect(desk.backlog[1].overdue).toBe(false);
  });

  it("breaks backlog ties by priority, then title", () => {
    const a = { ...task("b", { priority: "low" }), overdue: false };
    const b = { ...task("a", { priority: "high" }), overdue: false };
    const c = { ...task("c", { priority: "high" }), overdue: false };
    expect([a, c, b].sort(compareBacklog).map((t) => t.id)).toEqual([
      "a",
      "c",
      "b"
    ]);
  });

  it("lists planned work for the day, including a task with no deadline", () => {
    const desk = buildDesk({
      day: DAY,
      today: TODAY,
      backlog: [],
      planned: [
        task("no-deadline", { startDate: DAY }),
        task("later-deadline", { startDate: DAY, dueDate: "2026-12-15" }),
        task("other-day", { startDate: "2026-12-09" }),
        task("done", { startDate: DAY, status: "done" })
      ],
      due: []
    });
    expect(desk.planned.map((t) => t.id)).toEqual([
      "later-deadline",
      "no-deadline"
    ]);
    expect(desk.planned.every((t) => !t.alsoDue)).toBe(true);
  });

  it("shows a task once when planned and due on the same day", () => {
    const same = task("same", { startDate: DAY, dueDate: DAY });
    const desk = buildDesk({
      day: DAY,
      today: TODAY,
      backlog: [],
      planned: [same],
      due: [same, task("due-only", { dueDate: DAY })]
    });
    expect(desk.planned.map((t) => [t.id, t.alsoDue])).toEqual([
      ["same", true]
    ]);
    expect(desk.deadlines.map((t) => t.id)).toEqual(["due-only"]);
  });

  it("keeps a task planned on one day and due on another distinct on both days", () => {
    const split = task("split", { startDate: "2026-12-07", dueDate: DAY });
    const planningDay = buildDesk({
      day: "2026-12-07",
      today: TODAY,
      backlog: [],
      planned: [split],
      due: []
    });
    const deadlineDay = buildDesk({
      day: DAY,
      today: TODAY,
      backlog: [],
      planned: [],
      due: [split]
    });
    expect(planningDay.planned.map((t) => t.id)).toEqual(["split"]);
    expect(deadlineDay.deadlines.map((t) => t.id)).toEqual(["split"]);
  });
});

describe("checkPlan", () => {
  const open = { status: "todo", startDate: null, dueDate: "2026-12-10" };
  it("allows a day on or before the deadline", () => {
    expect(checkPlan(open, "2026-12-10")).toEqual({ ok: true });
    expect(checkPlan(open, "2026-12-01")).toEqual({ ok: true });
  });
  it("allows planning with no deadline and clearing a plan", () => {
    expect(checkPlan({ ...open, dueDate: null }, "2027-01-05")).toEqual({
      ok: true
    });
    expect(checkPlan({ ...open, startDate: "2026-12-03" }, null)).toEqual({
      ok: true
    });
  });
  it("refuses a day after the deadline and says the deadline was not changed", () => {
    const result = checkPlan(open, "2026-12-11");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("after_deadline");
      expect(result.message).toContain("Thu 10 Dec");
      expect(result.message).toContain("Fri 11 Dec");
      expect(result.message).toContain("deadline was not changed");
    }
  });
  it("compares across a year boundary as dates, not text of the month", () => {
    const due = { status: "todo", startDate: null, dueDate: "2027-01-02" };
    expect(checkPlan(due, "2026-12-31")).toEqual({ ok: true });
    expect(checkPlan(due, "2027-01-03").ok).toBe(false);
  });
  it("refuses closed tasks", () => {
    const result = checkPlan({ ...open, status: "done" }, DAY);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("closed");
  });
});

describe("weekStrip", () => {
  it("counts planned and due per day, counting same-day tasks once as planned", () => {
    const strip = weekStrip({
      days: ["2026-12-07", "2026-12-08", "2026-12-09"],
      tasks: [
        { id: "a", startDate: "2026-12-07", dueDate: "2026-12-07" },
        { id: "b", startDate: "2026-12-07", dueDate: "2026-12-09" },
        { id: "c", startDate: null, dueDate: "2026-12-09" }
      ],
      commitmentDates: ["2026-12-09", "2026-12-09"]
    });
    expect(strip).toEqual([
      { day: "2026-12-07", planned: 2, due: 0 },
      { day: "2026-12-08", planned: 0, due: 0 },
      { day: "2026-12-09", planned: 0, due: 4 }
    ]);
  });
});

describe("checkAssignmentPlan", () => {
  const open = { status: "in_progress", deadline: "2026-12-10" };
  it("allows a day on or before the deadline, and clearing the plan", () => {
    expect(checkAssignmentPlan(open, "2026-12-10")).toEqual({ ok: true });
    expect(checkAssignmentPlan(open, "2026-12-01")).toEqual({ ok: true });
    expect(checkAssignmentPlan(open, null)).toEqual({ ok: true });
  });
  it("refuses a day after the deadline with the task wording", () => {
    const refused = checkAssignmentPlan(open, "2026-12-11");
    const task = checkPlan(
      { status: "todo", startDate: null, dueDate: "2026-12-10" },
      "2026-12-11"
    );
    expect(refused.ok).toBe(false);
    expect(refused).toEqual(task);
  });
  it("refuses a finished assignment", () => {
    for (const status of ["submitted", "graded", "completed", "cancelled"]) {
      const result = checkAssignmentPlan({ ...open, status }, "2026-12-08");
      expect(result.ok).toBe(false);
      expect(result).toMatchObject({ code: "closed" });
    }
  });
});
