import { prisma } from "@/lib/prisma";
import { planUndo, type UndoRecord, type TaskFieldValues } from "@/lib/undo";

export type UndoOutcome = "restored" | "conflict" | "missing";

const dateValue = (value: string | null | undefined) =>
  value ? new Date(`${value}T00:00:00.000Z`) : null;

const dateText = (value: Date | null) =>
  value ? value.toISOString().slice(0, 10) : null;

/**
 * Applies an undo to the persisted row inside one transaction. The check and
 * the write share a transaction, so a concurrent change between them cannot be
 * overwritten. completedAt follows the same rule as updateTask: set when the
 * restored status is done, cleared otherwise.
 */
export async function applyTaskUndo(record: UndoRecord): Promise<UndoOutcome> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.task.findUnique({ where: { id: record.entityId } });
    if (!row) return "missing";
    const current: TaskFieldValues = {
      title: row.title,
      status: row.status,
      priority: row.priority,
      startDate: dateText(row.startDate),
      dueDate: dateText(row.dueDate)
    };
    const plan = planUndo(record, current);
    if (plan.kind === "conflict") return "conflict";
    const restore = plan.restore;
    const status = restore.status ?? row.status;
    const completedAt =
      status === "done"
        ? row.status === "done"
          ? row.completedAt
          : new Date()
        : null;
    await tx.task.update({
      where: { id: record.entityId },
      data: {
        ...(restore.title !== undefined
          ? { title: restore.title ?? row.title }
          : {}),
        ...(restore.status !== undefined ? { status } : {}),
        ...(restore.priority !== undefined
          ? { priority: restore.priority ?? row.priority }
          : {}),
        ...(restore.startDate !== undefined
          ? { startDate: dateValue(restore.startDate) }
          : {}),
        ...(restore.dueDate !== undefined
          ? { dueDate: dateValue(restore.dueDate) }
          : {}),
        completedAt
      }
    });
    return "restored";
  });
}
