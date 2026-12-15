import { isTaskClosed } from "@/lib/domain/status";

/**
 * Inbox and Today semantics for v5.0. Pure functions, so the rules are tested
 * without a database. Dates are "YYYY-MM-DD" strings or null, using the same
 * date-only convention as the rest of the app.
 *
 * - Inbox: an open task with neither a start date nor a due date. Completed
 *   and cancelled tasks are excluded, and assignments are never inbox items.
 * - Today placement for an open task:
 *   - due: the due date is the day. A task whose start and due dates both
 *     fall on the day appears once, as due.
 *   - planned: the start date is the day and the due date is absent or later.
 *     Planned work never changes the deadline.
 *   - none otherwise. Closed tasks never appear.
 *
 * Calendar, Timeline and the MCP planning output are changed in later phases.
 */
export type TaskDates = {
  status: string;
  startDate: string | null;
  dueDate: string | null;
};

export type TodayPlacement = "due" | "planned";

export function isInboxTask(task: TaskDates): boolean {
  return !isTaskClosed(task.status) && !task.startDate && !task.dueDate;
}

export function todayPlacement(
  task: TaskDates,
  day: string
): TodayPlacement | null {
  if (isTaskClosed(task.status)) return null;
  if (task.dueDate === day) return "due";
  if (task.startDate === day) return "planned";
  return null;
}
