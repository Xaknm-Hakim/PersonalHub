import { z } from "zod";
import { parseDateOnly } from "@/lib/domain/dates";
import { priorities, taskStatuses } from "@/lib/domain/status";
import { id, parse } from "@/lib/domain/validation";

/**
 * Browser-session undo for tasks. Each record stores the field values before
 * and after one reversible operation. Undo applies only while the row still
 * shows every `after` value; otherwise it reports a conflict instead of
 * overwriting a newer change.
 *
 * Permanent deletion is absent on purpose: it is a confirmed, non-undoable
 * action in v5.0. Records are plain data, so they are validated at runtime
 * with an allowlist of fields before anything touches the database.
 */
export const undoableOperations = [
  "complete",
  "reopen",
  "edit",
  "plan"
] as const;
export type UndoableOperation = (typeof undoableOperations)[number];

export const undoableTaskFields = [
  "title",
  "status",
  "priority",
  "startDate",
  "dueDate",
  "completedAt"
] as const;
export type UndoableTaskField = (typeof undoableTaskFields)[number];

/** Dates are "YYYY-MM-DD" (or null). completedAt is an ISO instant (or null). */
export type TaskFieldValues = Partial<{
  title: string;
  status: string;
  priority: string;
  startDate: string | null;
  dueDate: string | null;
  completedAt: string | null;
}>;

export type UndoRecord = {
  operation: UndoableOperation;
  entityId: string;
  before: TaskFieldValues;
  after: TaskFieldValues;
};

export type UndoPlan =
  | { kind: "apply"; restore: TaskFieldValues }
  | { kind: "conflict"; field: UndoableTaskField };

const realDate = z.string().refine((value) => {
  try {
    return parseDateOnly(value) !== null;
  } catch {
    return false;
  }
}, "Use a real YYYY-MM-DD date.");

const fieldValues = z
  .object({
    title: z.string().trim().min(1, "Required").max(300),
    status: z.enum(taskStatuses),
    priority: z.enum(priorities),
    startDate: realDate.nullable(),
    dueDate: realDate.nullable(),
    completedAt: z.string().datetime().nullable()
  })
  .partial()
  .strict();

const recordSchema = z
  .object({
    operation: z.enum(undoableOperations),
    entityId: id,
    before: fieldValues,
    after: fieldValues
  })
  .strict()
  .superRefine((record, context) => {
    const beforeKeys = Object.keys(record.before).sort().join(",");
    const afterKeys = Object.keys(record.after).sort().join(",");
    if (!beforeKeys || beforeKeys !== afterKeys)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Undo records must describe the same fields before and after."
      });
    // A status change always carries completedAt, so the completion timestamp
    // is restored exactly and never guessed.
    for (const side of [record.before, record.after]) {
      if ("status" in side && !("completedAt" in side))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Status changes must record completedAt on both sides."
        });
      // completedAt on its own is not a supported mutation, so it is refused.
      if ("completedAt" in side && !("status" in side))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "completedAt can only change together with status."
        });
      // A done task has a completion time; any other status has none.
      if (side.status !== undefined && side.completedAt !== undefined) {
        const done = side.status === "done";
        if (done !== (side.completedAt !== null))
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message:
              "A done task needs completedAt, and any other status must clear it."
          });
      }
    }
  });

/** Runtime validation of an undo record from any source. Throws ValidationError. */
export function parseUndoRecord(input: unknown): UndoRecord {
  return parse(recordSchema, input) as UndoRecord;
}

export function makeUndoRecord(
  operation: UndoableOperation,
  entityId: string,
  before: TaskFieldValues,
  after: TaskFieldValues
): UndoRecord {
  return parseUndoRecord({ operation, entityId, before, after });
}

/** `current` must hold the row's present values for every undoable field. */
export function planUndo(
  record: UndoRecord,
  current: TaskFieldValues
): UndoPlan {
  for (const field of Object.keys(record.after) as UndoableTaskField[]) {
    if ((current[field] ?? null) !== (record.after[field] ?? null))
      return { kind: "conflict", field };
  }
  return { kind: "apply", restore: record.before };
}
