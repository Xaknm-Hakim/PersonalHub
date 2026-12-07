import { isTaskClosed } from "@/lib/domain/status";

/**
 * Inbox and Today semantics for v5.0. Pure functions, so the rules are tested
 * without a database. Dates are "YYYY-MM-DD" strings or null.
 *
 * - Inbox: an open task with neither a start date nor a due date. Completed
 *   and cancelled tasks are excluded, and assignments are never inbox items.
 * - Today: a due date equal to the day, or, for a task with no due date, a
 *   start date equal to the day (planned work). A task whose start and due
 *   dates coincide appears once, as due. Deadlines are never changed.
 *
 * Existing planning surfaces key on dueDate only; they are not changed here.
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
  if (!task.dueDate && task.startDate === day) return "planned";
  return null;
}
