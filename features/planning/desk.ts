import { isAssignmentClosed, isTaskClosed } from "@/lib/domain/status";
import { formatDayShort } from "@/lib/workbench-context";

/**
 * Planning Desk rules. Pure functions with no queries and no clock, so the
 * rules are tested without a database. Dates are YYYY-MM-DD keys.
 *
 * - Backlog: an open task with no start date. A task that has only a deadline
 *   is in the backlog until it is planned; planning sets the start date and
 *   never changes the deadline.
 * - Planned for a day: an open task whose start date is the day.
 * - Deadlines for a day: an open task whose deadline is the day, unless it is
 *   already shown as planned that day (planned and due on the same day appear
 *   once, in Planned, marked as also due).
 * - Commitments: assignment deadlines and project targets on the day.
 */
export type DeskTask = {
  id: string;
  title: string;
  status: string;
  priority: string;
  startDate: string | null;
  dueDate: string | null;
  projectTitle: string | null;
};

export type DeskPlannedTask = DeskTask & {
  /** The deadline is the same day, so the task is not repeated under Deadlines. */
  alsoDue: boolean;
};

export type DeskBacklogTask = DeskTask & { overdue: boolean };

export type DeskCommitment = {
  key: string;
  entity: "task" | "assignment" | "project";
  /** Id of the record the inspector opens. */
  inspectId: string;
  title: string;
  status: string;
  priority: string;
  date: string;
  kind: "deadline" | "target";
  overdue: boolean;
  /** Planned start day of an assignment; null when it has none. */
  startDate: string | null;
};

export type Desk = {
  backlog: DeskBacklogTask[];
  planned: DeskPlannedTask[];
  deadlines: DeskTask[];
};

const priorityRank: Record<string, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3
};

/** Overdue first, then the nearest deadline, then priority, then title. Undated tasks come last. */
export function compareBacklog(a: DeskBacklogTask, b: DeskBacklogTask) {
  if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  }
  const pa = priorityRank[a.priority] ?? 2;
  const pb = priorityRank[b.priority] ?? 2;
  return pa - pb || a.title.localeCompare(b.title);
}

export function buildDesk(input: {
  day: string;
  today: string;
  backlog: readonly DeskTask[];
  planned: readonly DeskTask[];
  due: readonly DeskTask[];
}): Desk {
  const { day, today } = input;
  const open = (t: DeskTask) => !isTaskClosed(t.status);
  const backlog = input.backlog
    .filter((t) => open(t) && !t.startDate)
    .map((t) => ({
      ...t,
      overdue: Boolean(t.dueDate && t.dueDate < today)
    }))
    .sort(compareBacklog);
  const planned = input.planned
    .filter((t) => open(t) && t.startDate === day)
    .map((t) => ({ ...t, alsoDue: t.dueDate === day }))
    .sort(
      (a, b) =>
        (priorityRank[a.priority] ?? 2) - (priorityRank[b.priority] ?? 2) ||
        a.title.localeCompare(b.title)
    );
  const plannedIds = new Set(planned.map((t) => t.id));
  const deadlines = input.due
    .filter((t) => open(t) && t.dueDate === day && !plannedIds.has(t.id))
    .sort(
      (a, b) =>
        (priorityRank[a.priority] ?? 2) - (priorityRank[b.priority] ?? 2) ||
        a.title.localeCompare(b.title)
    );
  return { backlog, planned, deadlines };
}

export type PlanCheck =
  | { ok: true }
  | { ok: false; code: "closed" | "after_deadline"; message: string };

/**
 * Whether an open task can be planned for a day (or unplanned with null). The
 * start date must not be after the deadline. A refused plan explains why and
 * never offers to move the deadline silently.
 */
export function checkPlan(
  task: {
    status: string;
    startDate: string | null;
    dueDate: string | null;
  },
  target: string | null
): PlanCheck {
  if (isTaskClosed(task.status))
    return {
      ok: false,
      code: "closed",
      message:
        "This task is finished, so it cannot be planned. Reopen it to plan it again."
    };
  if (target && task.dueDate && target > task.dueDate)
    return {
      ok: false,
      code: "after_deadline",
      message: afterDeadlineMessage(task.dueDate, target)
    };
  return { ok: true };
}

function afterDeadlineMessage(deadline: string, target: string) {
  return `Its deadline is ${formatDayShort(deadline)}, which is before ${formatDayShort(target)}. Choose a day on or before the deadline, or change the deadline in the inspector first. The deadline was not changed.`;
}

/**
 * Whether an open assignment can be planned for a day (or unplanned with
 * null). It follows the assignment rule that the start date must not be after
 * the deadline, with the same refusal wording as a task. The deadline is
 * required on an assignment and is never changed by planning.
 */
export function checkAssignmentPlan(
  assignment: { status: string; deadline: string },
  target: string | null
): PlanCheck {
  if (isAssignmentClosed(assignment.status))
    return {
      ok: false,
      code: "closed",
      message:
        "This assignment is finished, so it cannot be planned. Reopen it in the inspector to plan it again."
    };
  if (target && target > assignment.deadline)
    return {
      ok: false,
      code: "after_deadline",
      message: afterDeadlineMessage(assignment.deadline, target)
    };
  return { ok: true };
}

/** One entry of the week strip under the date navigation. */
export type StripDay = {
  day: string;
  planned: number;
  due: number;
};

/** Counts per day for the week strip. Tasks planned and due on the same day count once, as planned. */
export function weekStrip(input: {
  days: readonly string[];
  tasks: readonly {
    id: string;
    startDate: string | null;
    dueDate: string | null;
  }[];
  commitmentDates: readonly string[];
}): StripDay[] {
  return input.days.map((day) => {
    const planned = input.tasks.filter((t) => t.startDate === day).length;
    const dueTasks = input.tasks.filter(
      (t) => t.dueDate === day && t.startDate !== day
    ).length;
    const commitments = input.commitmentDates.filter((d) => d === day).length;
    return { day, planned, due: dueTasks + commitments };
  });
}
