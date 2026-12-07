/**
 * Browser-session undo is limited to reversible field changes on tasks. Each
 * record stores the field values before and after one operation. Undo applies
 * only while the row still shows every `after` value; otherwise it reports a
 * conflict instead of overwriting a newer change.
 *
 * Permanent deletion is deliberately absent: it is a confirmed, non-undoable
 * action in v5.0.
 */
export const undoableTaskFields = [
  "title",
  "status",
  "priority",
  "startDate",
  "dueDate"
] as const;

export type UndoableTaskField = (typeof undoableTaskFields)[number];

export const undoableOperations = [
  "complete",
  "reopen",
  "edit",
  "plan"
] as const;
export type UndoableOperation = (typeof undoableOperations)[number];

/** Dates are "YYYY-MM-DD" strings, or null when unset. */
export type TaskFieldValues = Partial<Record<UndoableTaskField, string | null>>;

export type UndoRecord = {
  operation: UndoableOperation;
  entityId: string;
  before: TaskFieldValues;
  after: TaskFieldValues;
};

export type UndoPlan =
  | { kind: "apply"; restore: TaskFieldValues }
  | { kind: "conflict"; field: UndoableTaskField };

export function makeUndoRecord(
  operation: UndoableOperation,
  entityId: string,
  before: TaskFieldValues,
  after: TaskFieldValues
): UndoRecord {
  const beforeKeys = Object.keys(before).sort().join(",");
  const afterKeys = Object.keys(after).sort().join(",");
  if (!beforeKeys || beforeKeys !== afterKeys)
    throw new Error(
      "Undo records must describe the same fields before and after."
    );
  for (const field of Object.keys(after))
    if (!(undoableTaskFields as readonly string[]).includes(field))
      throw new Error(`Field ${field} is not undoable.`);
  return { operation, entityId, before, after };
}

/** `current` must hold the row's present values for the recorded fields. */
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
