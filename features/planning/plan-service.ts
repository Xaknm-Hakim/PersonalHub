import { prisma } from "@/lib/prisma";
import { dateOnly, parseDateOnly } from "@/lib/domain/dates";
import { id, parse } from "@/lib/domain/validation";
import { editUndoRecord } from "@/features/tasks/service";
import type { UndoRecord } from "@/lib/undo";
import { checkPlan } from "./desk";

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
      code: "closed" | "after_deadline";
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
    const item = await tx.task.update({
      where: { id: taskId },
      data: { startDate: target ? parseDateOnly(target, "startDate") : null }
    });
    return {
      ok: true as const,
      title: item.title,
      from: current.startDate,
      to: target,
      undo: editUndoRecord(taskId, existing, item)
    };
  });
}
