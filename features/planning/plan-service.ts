import { prisma } from "@/lib/prisma";
import { dateOnly, parseDateOnly } from "@/lib/domain/dates";
import { id, parse } from "@/lib/domain/validation";
import { editUndoRecord, lockTask } from "@/features/tasks/service";
import type { UndoRecord } from "@/lib/undo";
import { checkAssignmentPlan, checkPlan } from "./desk";

export type PlanOutcome =
  | {
      ok: true;
      title: string;
      from: string | null;
      to: string | null;
      /** Null when the task was already on that day, so nothing changed. */
      undo: UndoRecord | null;
    }
  | {
      ok: false;
      code: "closed" | "after_deadline" | "conflict";
      title: string;
      message: string;
    }
  | null;

/**
 * Plans an open task for a day, moves it, or clears its planned date. Only the
 * start date is written: the deadline is never changed, and a plan that would
 * put the start date after the deadline is refused with an explanation. The
 * check and the write share one transaction. Returns null when the task no
 * longer exists.
 */
export async function planTask(
  idValue: string,
  targetValue: string | null
): Promise<PlanOutcome> {
  const taskId = parse(id, idValue);
  const target = targetValue
    ? dateOnly(parseDateOnly(targetValue, "startDate"))
    : null;
  return prisma.$transaction(async (tx) => {
    await lockTask(tx, taskId);
    const existing = await tx.task.findUnique({ where: { id: taskId } });
    if (!existing) return null;
    const current = {
      status: existing.status,
      startDate: dateOnly(existing.startDate),
      dueDate: dateOnly(existing.dueDate)
    };
    const check = checkPlan(current, target);
    if (!check.ok)
      return {
        ok: false as const,
        code: check.code,
        title: existing.title,
        message: check.message
      };
    if (current.startDate === target)
      return {
        ok: true as const,
        title: existing.title,
        from: target,
        to: target,
        undo: null
      };
    // The write repeats every value the check relied on. If the status or the
    // deadline changed after the read, nothing is written and the user is told to retry.
    const written = await tx.task.updateMany({
      where: {
        id: taskId,
        status: existing.status,
        startDate: existing.startDate,
        dueDate: existing.dueDate
      },
      data: { startDate: target ? parseDateOnly(target, "startDate") : null }
    });
    if (written.count !== 1)
      return {
        ok: false as const,
        code: "conflict" as const,
        title: existing.title,
        message:
          "This task changed while you were planning it, so nothing was changed. Try again."
      };
    const item = await tx.task.findUniqueOrThrow({ where: { id: taskId } });
    return {
      ok: true as const,
      title: item.title,
      from: current.startDate,
      to: target,
      undo: editUndoRecord(taskId, existing, item)
    };
  });
}

export type AssignmentPlanOutcome =
  | {
      ok: true;
      title: string;
      from: string | null;
      to: string | null;
    }
  | {
      ok: false;
      code: "closed" | "after_deadline" | "conflict";
      title: string;
      message: string;
    }
  | null;

/**
 * Plans an open assignment for a day, moves it, or clears its start date. Only
 * the start date is written. The same rule as the assignment form applies: the
 * start date may not be after the deadline, and the deadline is never changed.
 * The write repeats the values the check relied on, so a concurrent edit makes
 * it a no-op with a retry message. Returns null when the assignment no longer
 * exists. Browser-session undo covers tasks only, so there is no undo record.
 */
export async function planAssignment(
  idValue: string,
  targetValue: string | null
): Promise<AssignmentPlanOutcome> {
  const assignmentId = parse(id, idValue);
  const target = targetValue
    ? dateOnly(parseDateOnly(targetValue, "startDate"))
    : null;
  return prisma.$transaction(async (tx) => {
    const existing = await tx.assignment.findUnique({
      where: { id: assignmentId }
    });
    if (!existing) return null;
    const title = `${existing.courseCode}: ${existing.title}`;
    const current = {
      status: existing.status,
      startDate: dateOnly(existing.startDate),
      deadline: dateOnly(existing.deadline)!
    };
    const check = checkAssignmentPlan(current, target);
    if (!check.ok)
      return {
        ok: false as const,
        code: check.code,
        title,
        message: check.message
      };
    if (current.startDate === target)
      return { ok: true as const, title, from: target, to: target };
    const written = await tx.assignment.updateMany({
      where: {
        id: assignmentId,
        status: existing.status,
        startDate: existing.startDate,
        deadline: existing.deadline
      },
      data: { startDate: target ? parseDateOnly(target, "startDate") : null }
    });
    if (written.count !== 1)
      return {
        ok: false as const,
        code: "conflict" as const,
        title,
        message:
          "This assignment changed while you were planning it, so nothing was changed. Try again."
      };
    return { ok: true as const, title, from: current.startDate, to: target };
  });
}
