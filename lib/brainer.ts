/**
 * Brainer: Eisenhower placement for open tasks and assignments. Pure functions
 * with no React or database access, so the formula can be unit tested.
 *
 * Score = priority points (high 3, medium 2, low 1, urgent 3) plus 1 for an
 * assignment or a task tagged PPD. Important means a score of 3 or more.
 * Urgent means overdue, or due today, tomorrow or the day after (calendar days).
 * A missing due date is never urgent. The Doing status earns no bump.
 *
 * Dates are "YYYY-MM-DD" strings. They are compared as UTC calendar days, so
 * the server's time zone never shifts a due date.
 */

const DAY_MS = 86_400_000;

export type BrainerKind = "task" | "assignment";
export type BrainerStatus = "todo" | "doing" | "done";
export type Quadrant = "do" | "delegate" | "schedule" | "delete";

export type BrainerItem = {
  id: string;
  kind: BrainerKind;
  title: string;
  /** The raw status stored on the record, kept for display. */
  rawStatus: string;
  status: BrainerStatus;
  priority: string;
  dueDate: string | null;
  completedDate: string | null;
  tags: string[];
};

const priorityPoints: Record<string, number> = {
  low: 1,
  medium: 2,
  high: 3,
  urgent: 3
};

export const quadrantFlags: Record<
  Quadrant,
  { urgent: boolean; important: boolean; label: string }
> = {
  do: { urgent: true, important: true, label: "Do first" },
  delegate: { urgent: true, important: false, label: "Delegate" },
  schedule: { urgent: false, important: true, label: "Schedule" },
  delete: { urgent: false, important: false, label: "Delete" }
};

/** Lifecycle bucket for a raw status. Cancelled work and submitted assignments count as done. */
export function bucketStatus(
  kind: BrainerKind,
  rawStatus: string
): BrainerStatus {
  if (kind === "task") {
    if (rawStatus === "doing") return "doing";
    if (rawStatus === "done" || rawStatus === "cancelled") return "done";
    return "todo";
  }
  if (rawStatus === "in_progress") return "doing";
  if (
    rawStatus === "submitted" ||
    rawStatus === "graded" ||
    rawStatus === "completed" ||
    rawStatus === "cancelled"
  ) {
    return "done";
  }
  return "todo";
}

/** Whole calendar days from `from` to `to`, both "YYYY-MM-DD". Negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((dayNumber(to) - dayNumber(from)) / DAY_MS);
}

function dayNumber(iso: string): number {
  const [year, month, day] = iso.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

export function hasPpdTag(tags: readonly string[]): boolean {
  return tags.some((tag) => tag.trim().toLowerCase() === "ppd");
}

export type BrainerAnalysis = {
  base: number;
  bonus: number;
  bonusReason: "assignment" | "PPD tag" | null;
  score: number;
  important: boolean;
  urgent: boolean;
  days: number | null;
  quadrant: Quadrant;
};

export function analyseItem(item: BrainerItem, today: string): BrainerAnalysis {
  const base = priorityPoints[item.priority] ?? 2;
  const bonusReason: BrainerAnalysis["bonusReason"] =
    item.kind === "assignment"
      ? "assignment"
      : hasPpdTag(item.tags)
        ? "PPD tag"
        : null;
  const bonus = bonusReason ? 1 : 0;
  const score = base + bonus;
  const important = score >= 3;
  const days = item.dueDate ? daysBetween(today, item.dueDate) : null;
  const urgent = days !== null && days <= 2;
  return {
    base,
    bonus,
    bonusReason,
    score,
    important,
    urgent,
    days,
    quadrant: quadrantFor(urgent, important)
  };
}

export function quadrantFor(urgent: boolean, important: boolean): Quadrant {
  if (urgent) return important ? "do" : "delegate";
  return important ? "schedule" : "delete";
}

/**
 * The priority a drag writes. Moving to Important picks the lowest priority
 * that reaches 3: Medium when the +1 bonus applies, else High. Moving to Not
 * important always picks Low. Only priority ever changes, never the due date.
 */
export function priorityForImportance(
  important: boolean,
  bonus: boolean
): "high" | "medium" | "low" {
  if (!important) return "low";
  return bonus ? "medium" : "high";
}

/** Completed items older than `days` calendar days are hidden unless the owner asks. */
export function isHiddenByAge(
  item: BrainerItem,
  today: string,
  days = 14
): boolean {
  if (item.status !== "done" || !item.completedDate) return false;
  return daysBetween(item.completedDate, today) > days;
}

export function urgencyText(analysis: BrainerAnalysis): string {
  const { days } = analysis;
  if (days === null) return "No due date, so not urgent";
  if (days < 0)
    return `Overdue by ${-days} ${-days === 1 ? "day" : "days"}, so urgent`;
  if (days === 0) return "Due today, so urgent";
  if (days === 1) return "Due tomorrow, so urgent";
  if (days === 2) return "Due in 2 days, so urgent";
  return `Due in ${days} days, so not urgent`;
}

export function scoreText(
  item: BrainerItem,
  analysis: BrainerAnalysis
): string {
  const bonus = analysis.bonusReason
    ? ` plus 1 for ${analysis.bonusReason}`
    : "";
  return `${item.priority} ${analysis.base}${bonus}, total ${analysis.score}`;
}
