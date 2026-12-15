import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/web-session", () => ({
  requireOwnerAction: vi.fn(async () => undefined)
}));

import { prisma } from "@/lib/prisma";
import { planTaskAction } from "@/app/planning/actions";
import { planningDeskData } from "@/features/planning/desk-query";
import { upcomingPlannedRows } from "@/features/planning/inbox-query";
import { planTask } from "@/features/planning/plan-service";
import { applyTaskUndo } from "@/features/tasks/undo";
import {
  assertDisposableDatabase,
  disposableDatabase
} from "./support/disposable-database";
disposableDatabase();

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const form = (id: string, startDate: string) => {
  const data = new FormData();
  data.set("id", id);
  data.set("startDate", startDate);
  return data;
};
const row = (id: string) => prisma.task.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await assertDisposableDatabase((sql) => prisma.$queryRawUnsafe(sql));
  await prisma.assignment.deleteMany();
  await prisma.project.deleteMany();
  await prisma.task.deleteMany();
});

describe("planning writes only the start date", () => {
  it("plans a backlog task without touching its deadline", async () => {
    await prisma.task.create({
      data: { id: "t1", title: "Deadline only", dueDate: d("2026-12-20") }
    });
    const result = await planTaskAction(form("t1", "2026-12-09"));
    expect(result).toMatchObject({ ok: true, title: "Deadline only" });
    const saved = await row("t1");
    expect(saved.startDate).toEqual(d("2026-12-09"));
    expect(saved.dueDate).toEqual(d("2026-12-20"));
  });

  it("reschedules and unplans, and records a planning undo", async () => {
    await prisma.task.create({
      data: { id: "t2", title: "Move me", startDate: d("2026-12-09") }
    });
    const moved = await planTaskAction(form("t2", "2026-12-10"));
    expect(moved.ok && moved.undo).toMatchObject({
      operation: "plan",
      before: { startDate: "2026-12-09" },
      after: { startDate: "2026-12-10" }
    });
    const cleared = await planTaskAction(form("t2", ""));
    expect(cleared).toMatchObject({
      ok: true,
      verb: "Moved to the backlog:"
    });
    expect((await row("t2")).startDate).toBeNull();
  });

  it("does nothing, with no undo, when the task is already on that day", async () => {
    await prisma.task.create({
      data: { id: "t3", title: "Same", startDate: d("2026-12-09") }
    });
    const result = await planTask("t3", "2026-12-09");
    expect(result).toMatchObject({ ok: true, undo: null });
  });
});

describe("an invalid reschedule is refused", () => {
  it("refuses a start date after the deadline, explains it and leaves both dates alone", async () => {
    await prisma.task.create({
      data: {
        id: "t4",
        title: "Tight",
        startDate: d("2026-12-08"),
        dueDate: d("2026-12-08")
      }
    });
    const result = await planTaskAction(form("t4", "2026-12-09"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Tight");
      expect(result.message).toContain("Tue 8 Dec");
      expect(result.message).toContain("deadline was not changed");
    }
    const saved = await row("t4");
    expect(saved.startDate).toEqual(d("2026-12-08"));
    expect(saved.dueDate).toEqual(d("2026-12-08"));
  });

  it("refuses planning an overdue task for today and does not move its deadline", async () => {
    await prisma.task.create({
      data: { id: "t5", title: "Overdue", dueDate: d("2026-12-01") }
    });
    const result = await planTaskAction(form("t5", "2026-12-07"));
    expect(result.ok).toBe(false);
    expect((await row("t5")).dueDate).toEqual(d("2026-12-01"));
    expect((await row("t5")).startDate).toBeNull();
  });

  it("refuses finished tasks and unknown dates, and reports a missing task", async () => {
    await prisma.task.create({
      data: { id: "t6", title: "Done", status: "done", completedAt: new Date() }
    });
    expect((await planTaskAction(form("t6", "2026-12-09"))).ok).toBe(false);
    await prisma.task.create({ data: { id: "t7", title: "Open" } });
    const bad = await planTaskAction(form("t7", "2026-02-31"));
    expect(bad.ok).toBe(false);
    const missing = await planTaskAction(form("nope", "2026-12-09"));
    expect(missing).toEqual({
      ok: false,
      message: "This task no longer exists."
    });
  });
});

describe("planning under concurrent deadline changes", () => {
  it("never leaves a start date after the deadline when plans and deadline edits race", async () => {
    const { updateTask } = await import("@/features/tasks/service");
    for (let round = 0; round < 15; round += 1) {
      const task = await prisma.task.create({
        data: {
          title: `Race ${round}`,
          status: "todo",
          startDate: d("2031-01-05"),
          dueDate: d("2031-01-20")
        }
      });
      const plans = Array.from({ length: 3 }, (_, i) =>
        planTask(task.id, `2031-01-${String(10 + i).padStart(2, "0")}`)
      );
      const edits = [
        updateTask(task.id, {
          dueDate: "2031-01-08",
          status: "todo",
          priority: "medium",
          title: `Race ${round}`
        }).catch(() => null)
      ];
      const outcomes = await Promise.allSettled([...plans, ...edits]);
      const row = await prisma.task.findUniqueOrThrow({
        where: { id: task.id }
      });
      if (row.startDate && row.dueDate)
        expect(row.startDate.getTime()).toBeLessThanOrEqual(
          row.dueDate.getTime()
        );
      for (const outcome of outcomes.slice(0, 3)) {
        const value =
          outcome.status === "fulfilled"
            ? (outcome.value as { ok?: boolean; code?: string } | null)
            : null;
        if (value && value.ok === false)
          expect(["after_deadline", "conflict"]).toContain(value.code);
      }
    }
  });

  it("refuses a plan whose deadline was moved earlier before the write, with conflict or refusal", async () => {
    const task = await prisma.task.create({
      data: {
        title: "Moved",
        status: "todo",
        startDate: null,
        dueDate: d("2031-02-01")
      }
    });
    await prisma.task.update({
      where: { id: task.id },
      data: { dueDate: d("2031-01-15") }
    });
    const result = await planTask(task.id, "2031-01-20");
    expect(result?.ok).toBe(false);
    expect(result && result.ok === false && result.code).toBe("after_deadline");
    const current = await row(task.id);
    expect(current.startDate).toBeNull();
  });
});

describe("undo of a planning change", () => {
  it("restores the earlier start date and leaves the deadline", async () => {
    await prisma.task.create({
      data: {
        id: "t8",
        title: "Undo me",
        startDate: d("2026-12-09"),
        dueDate: d("2026-12-15")
      }
    });
    const moved = await planTaskAction(form("t8", "2026-12-11"));
    if (!moved.ok || !moved.undo) throw new Error("expected an undo record");
    expect(await applyTaskUndo(moved.undo)).toBe("restored");
    const saved = await row("t8");
    expect(saved.startDate).toEqual(d("2026-12-09"));
    expect(saved.dueDate).toEqual(d("2026-12-15"));
  });

  it("reports a conflict instead of overwriting a newer change", async () => {
    await prisma.task.create({
      data: { id: "t9", title: "Raced", startDate: d("2026-12-09") }
    });
    const moved = await planTaskAction(form("t9", "2026-12-10"));
    await planTask("t9", "2026-12-12");
    if (!moved.ok || !moved.undo) throw new Error("expected an undo record");
    expect(await applyTaskUndo(moved.undo)).toBe("conflict");
    expect((await row("t9")).startDate).toEqual(d("2026-12-12"));
  });
});

describe("Planning Desk and Today projections", () => {
  it("separates backlog, planned work, deadlines and commitments for a day", async () => {
    const day = "2026-12-08";
    await prisma.task.createMany({
      data: [
        { id: "undated", title: "Undated" },
        { id: "dl-only", title: "Deadline only", dueDate: d("2026-12-30") },
        { id: "late", title: "Overdue backlog", dueDate: d("2026-12-01") },
        { id: "start-only", title: "Start only", startDate: d(day) },
        {
          id: "same",
          title: "Same day",
          startDate: d(day),
          dueDate: d(day)
        },
        {
          id: "split",
          title: "Planned earlier",
          startDate: d("2026-12-07"),
          dueDate: d(day)
        },
        { id: "closed", title: "Done", status: "done", startDate: d(day) }
      ]
    });
    await prisma.assignment.create({
      data: {
        id: "as1",
        courseCode: "CS1",
        courseName: "Course",
        title: "Lab",
        type: "lab",
        deadline: d(day)
      }
    });
    await prisma.project.create({
      data: { id: "pr1", title: "Target", targetDate: d(day) }
    });
    const days = [
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12"
    ];
    const data = await planningDeskData(day, "2026-12-07", days);
    expect(data.backlog.map((t) => t.id)).toEqual([
      "late",
      "dl-only",
      "undated"
    ]);
    expect(data.backlog[0].overdue).toBe(true);
    expect(data.planned.map((t) => t.id).sort()).toEqual([
      "same",
      "start-only"
    ]);
    expect(data.planned.find((t) => t.id === "same")?.alsoDue).toBe(true);
    expect(data.deadlines.map((t) => t.id)).toEqual(["split"]);
    expect(data.commitments.map((c) => [c.entity, c.inspectId])).toEqual(
      expect.arrayContaining([
        ["assignment", "as1"],
        ["project", "pr1"]
      ])
    );
    expect(data.strip.find((s) => s.day === day)).toMatchObject({
      planned: 2
    });
    expect(data.overdue.map((c) => c.inspectId)).not.toContain("late");
  });

  it("returns start-date-only tasks in the next seven days for Today, across a year boundary", async () => {
    await prisma.task.createMany({
      data: [
        { id: "u-in", title: "In window", startDate: d("2027-01-02") },
        { id: "u-edge", title: "Edge", startDate: d("2027-01-04") },
        { id: "u-out", title: "Beyond", startDate: d("2027-01-05") },
        { id: "u-today", title: "Today", startDate: d("2026-12-28") },
        {
          id: "u-done",
          title: "Done",
          status: "done",
          startDate: d("2027-01-01")
        },
        {
          id: "u-deadline",
          title: "Later deadline",
          startDate: d("2026-12-30"),
          dueDate: d("2027-02-01")
        }
      ]
    });
    const rows = await upcomingPlannedRows("2026-12-28");
    expect(rows.map((r) => r.id)).toEqual(["u-deadline", "u-in", "u-edge"]);
    expect(rows[0]).toMatchObject({
      startDate: "2026-12-30",
      dueDate: "2027-02-01",
      placement: "planned"
    });
  });
});
