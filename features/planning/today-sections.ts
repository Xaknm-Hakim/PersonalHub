import type { PlanningItem } from "./service";
import type { TodayPlacement } from "./inbox";

/** A task row as returned by todayTaskRows. */
export type TodayTaskRow = {
  id: string;
  title: string;
  status: string;
  priority: string;
  startDate: string | null;
  dueDate: string | null;
  placement: TodayPlacement;
};

export type TodayRow = {
  key: string;
  entity: "task" | "assignment" | "project";
  id: string;
  title: string;
  status: string;
  priority: string;
  href: string;
  /** The planned (start) date, shown as planned work and never as a deadline. */
  planned: string | null;
  /** The deadline, due or target date. */
  deadline: string | null;
  /** Only open tasks can be completed from the Workbench in this phase. */
  completableTask: boolean;
  /** Open assignments can be marked complete from Today. */
  completableAssignment: boolean;
};

export type TodaySections = {
  planned: TodayRow[];
  due: TodayRow[];
  overdue: TodayRow[];
  assignments: TodayRow[];
  upcoming: TodayRow[];
};

const fromTask = (row: TodayTaskRow): TodayRow => ({
  key: `task-${row.id}`,
  entity: "task",
  id: row.id,
  title: row.title,
  status: row.status,
  priority: row.priority,
  href: `/tasks?edit=${row.id}`,
  planned: row.startDate,
  deadline: row.dueDate,
  completableTask: true,
  completableAssignment: false
});

const fromItem = (item: PlanningItem): TodayRow => ({
  key: `${item.entity}-${item.id}`,
  entity: item.entity,
  id: item.id,
  title: item.title,
  status: item.status,
  priority: item.priority,
  href: item.href,
  planned: item.startDate,
  deadline: item.date,
  completableTask: item.entity === "task" && !item.closed,
  completableAssignment: item.entity === "assignment" && !item.closed
});

/**
 * Groups Today into sections so each entity appears in exactly one. Tasks
 * placed for today (planned or due) win over the overdue and upcoming lists,
 * and assignments due today or overdue appear only in the assignments section.
 * Pure: no queries and no clock.
 */
export function buildTodaySections(input: {
  todayRows: readonly TodayTaskRow[];
  today: readonly PlanningItem[];
  overdue: readonly PlanningItem[];
  comingSoon: readonly PlanningItem[];
}): TodaySections {
  const seen = new Set<string>();
  const take = (row: TodayRow) => {
    if (seen.has(row.key)) return false;
    seen.add(row.key);
    return true;
  };
  const taskRows = input.todayRows.map(fromTask);
  const planned = taskRows.filter(
    (_, i) => input.todayRows[i].placement === "planned"
  );
  const dueTasks = taskRows.filter(
    (_, i) => input.todayRows[i].placement === "due"
  );
  planned.forEach(take);
  dueTasks.forEach(take);
  const keep = (items: readonly PlanningItem[], entities: string[]) =>
    items
      .filter((i) => entities.includes(i.entity) && i.event !== "completed")
      .map(fromItem)
      .filter(take);
  const assignments = [
    ...keep(input.today, ["assignment"]),
    ...keep(input.overdue, ["assignment"])
  ];
  const dueProjects = keep(input.today, ["project"]);
  const overdue = keep(input.overdue, ["task", "project"]);
  const upcoming = keep(input.comingSoon, ["task", "assignment", "project"]);
  return {
    planned,
    due: [...dueTasks, ...dueProjects],
    overdue,
    assignments,
    upcoming
  };
}
