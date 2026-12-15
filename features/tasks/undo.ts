import { prisma } from "@/lib/prisma";
import { parseDateOnly, dateOnly } from "@/lib/domain/dates";
import {
  planUndo,
  type TaskFieldValues,
  type UndoRecord,
  type UndoableTaskField
} from "@/lib/undo";

/**
 * "conflict": a recorded field changed since the operation.
 * "invalid": restoring would break a task invariant, such as startDate after dueDate.
 * "missing": the task no longer exists.
 * This module has no Server Action yet. Exposing it requires owner authentication.
 */
export type UndoOutcome = "restored" | "conflict" | "invalid" | "missing";

const dateField = new Set<UndoableTaskField>(["startDate", "dueDate"]);

function projectRow(row: {
  title: string;
  status: string;
  priority: string;
  startDate: Date | null;
  dueDate: Date | null;
  completedAt: Date | null;
}): TaskFieldValues {
  return {
    title: row.title,
    status: row.status,
    priority: row.priority,
    startDate: dateOnly(row.startDate),
    dueDate: dateOnly(row.dueDate),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null
  };
}

/**
 * Fields the conditional write must still match. Restoring a date also depends
 * on the other date, and restoring a status depends on completedAt, so those
 * are watched too. A concurrent change to any of them yields a conflict.
 */
function watchedFields(record: UndoRecord, restore: TaskFieldValues) {
  const watched = new Set<UndoableTaskField>(
    Object.keys(record.after) as UndoableTaskField[]
  );
  const touched = Object.keys(restore) as UndoableTaskField[];
  if (touched.some((field) => dateField.has(field)))
    for (const field of ["startDate", "dueDate"] as const) watched.add(field);
  if (touched.includes("status") || touched.includes("completedAt"))
    for (const field of ["status", "completedAt"] as const) watched.add(field);
  return [...watched];
}

/**
 * Applies an undo to the persisted row. The current values are read, planned,
 * and then written with a conditional update that repeats every watched field.
 * Zero updated rows means something changed in between, so the result is a conflict.
 * completedAt changes only when the restore includes it.
 */
export async function applyTaskUndo(record: UndoRecord): Promise<UndoOutcome> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.task.findUnique({ where: { id: record.entityId } });
    if (!row) return "missing";
    const current = projectRow(row);
    const plan = planUndo(record, current);
    if (plan.kind === "conflict") return "conflict";
    const restore = plan.restore;

    // Validate the resulting pair of dates against the row we are about to match.
    const nextStart =
      "startDate" in restore ? restore.startDate : current.startDate;
    const nextDue = "dueDate" in restore ? restore.dueDate : current.dueDate;
    if (nextStart && nextDue && nextStart > nextDue) return "invalid";

    const where: Record<string, unknown> = { id: record.entityId };
    for (const field of watchedFields(record, restore)) {
      where[field] = row[field as keyof typeof row];
    }

    const data: Record<string, unknown> = {};
    if (restore.title !== undefined) data.title = restore.title;
    if (restore.status !== undefined) data.status = restore.status;
    if (restore.priority !== undefined) data.priority = restore.priority;
    if (restore.startDate !== undefined)
      data.startDate = parseDateOnly(restore.startDate, "startDate");
    if (restore.dueDate !== undefined)
      data.dueDate = parseDateOnly(restore.dueDate, "dueDate");
    if (restore.completedAt !== undefined)
      data.completedAt = restore.completedAt
        ? new Date(restore.completedAt)
        : null;

    const result = await tx.task.updateMany({ where, data });
    return result.count === 1 ? "restored" : "conflict";
  });
}
