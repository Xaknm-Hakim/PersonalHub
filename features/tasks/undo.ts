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
    // The write is conditional on every recorded field still holding its
    // expected value, so a concurrent change between read and write cannot be
    // overwritten. Zero updated rows means a conflict.
    const expected = Object.keys(record.after).reduce<Record<string, unknown>>(
      (where, field) => ({ ...where, [field]: row[field as keyof typeof row] }),
      {}
    );
    const result = await tx.task.updateMany({
      where: { id: record.entityId, ...expected },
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
    if (result.count !== 1) return "conflict";
    return "restored";
  });
}
