import type { UndoRecord } from "@/lib/undo";

/** Plain-language names for the fields an undo record can restore. */
const restoredLabel: Record<string, string> = {
  title: "title",
  status: "status",
  priority: "priority",
  startDate: "start date",
  dueDate: "deadline"
};

const notRestoredLabel: Record<string, string> = {
  description: "description",
  project: "project",
  tags: "tags"
};

export type UndoCopy = {
  /** Fields undo puts back, in a stable order. Empty when undo is not available. */
  restores: string[];
  /** Changed fields undo leaves as they are. */
  keeps: string[];
  /** Whether the Undo button should be offered at all. */
  canUndo: boolean;
};

/**
 * Describes exactly what an undo will and will not do, so a partly reversible
 * edit is never presented as fully reversible. Completion-time changes are
 * implied by status and are not listed separately.
 */
export function describeUndo(
  record: UndoRecord | null,
  notRestored: readonly string[] = []
): UndoCopy {
  const fields = record
    ? Object.keys(record.before).filter((field) => field !== "completedAt")
    : [];
  const restores = [
    ...new Set(fields.map((field) => restoredLabel[field] ?? field))
  ];
  const keeps = notRestored.map((field) => notRestoredLabel[field] ?? field);
  return { restores, keeps, canUndo: restores.length > 0 };
}

/** Joins labels as "a", "a and b", or "a, b and c". */
export function listLabels(labels: readonly string[]): string {
  if (labels.length <= 1) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}
