import { prisma } from "@/lib/prisma";
import { closedTaskStatuses } from "@/lib/domain/status";
import { dateOnly } from "@/lib/domain/dates";
import { planningQuery, type PlanningItem } from "@/features/planning/service";

/**
 * Workbench calendar projection. It is internal to the Workbench: the existing
 * calendarItems function and the API and MCP planning outputs are unchanged.
 *
 * Three kinds of date stay distinct:
 * - planned: an open task's start date, the day it is meant to be worked on.
 * - deadline: a task due date or an assignment deadline.
 * - target: a project target date.
 * A project completion is listed as "completed". A task planned and due on the
 * same day appears once, as a deadline marked as also planned.
 *
 * Google Calendar is outbound only, so external events are never part of this
 * projection.
 */
export type CalendarKind = "planned" | "deadline" | "target" | "completed";

export type WorkbenchCalendarEntry = {
  key: string;
  date: string;
  kind: CalendarKind;
  entity: "task" | "assignment" | "project";
  /** Id of the record the inspector opens. */
  inspectId: string;
  title: string;
  status: string;
  priority: string;
  overdue: boolean;
  closed: boolean;
  /** A deadline that is also the task's planned day, so no separate planned entry exists. */
  alsoPlanned: boolean;
};

export type PlannedTaskRow = {
  id: string;
  title: string;
  status: string;
  priority: string;
  startDate: string;
  dueDate: string | null;
};

const kindOrder: Record<CalendarKind, number> = {
  planned: 0,
  deadline: 1,
  target: 2,
  completed: 3
};

const kindOf = (item: PlanningItem): CalendarKind =>
  item.event === "completed"
    ? "completed"
    : item.entity === "project"
      ? "target"
      : "deadline";

/** Pure merge of the deadline-oriented planning items and the planned tasks. */
export function mergeCalendarEntries(input: {
  items: readonly PlanningItem[];
  planned: readonly PlannedTaskRow[];
  filters?: { type?: string; status?: string };
}): WorkbenchCalendarEntry[] {
  const entries: WorkbenchCalendarEntry[] = input.items.map((item) => ({
    key: `${kindOf(item)}-${item.entity}-${item.id}`,
    date: item.date,
    kind: kindOf(item),
    entity: item.entity,
    inspectId: item.id.split(":")[0],
    title: item.title,
    status: item.status,
    priority: item.priority,
    overdue: item.overdue,
    closed: item.closed,
    alsoPlanned: false
  }));
  const deadlineAt = new Map(
    entries
      .filter((e) => e.kind === "deadline" && e.entity === "task")
      .map((e) => [`${e.inspectId}@${e.date}`, e])
  );
  for (const task of input.planned) {
    const same = deadlineAt.get(`${task.id}@${task.startDate}`);
    if (same) {
      same.alsoPlanned = true;
      continue;
    }
    entries.push({
      key: `planned-task-${task.id}`,
      date: task.startDate,
      kind: "planned",
      entity: "task",
      inspectId: task.id,
      title: task.title,
      status: task.status,
      priority: task.priority,
      overdue: false,
      closed: false,
      alsoPlanned: false
    });
  }
  const { type, status } = input.filters ?? {};
  return entries
    .filter(
      (e) => (!type || e.entity === type) && (!status || e.status === status)
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        kindOrder[a.kind] - kindOrder[b.kind] ||
        a.title.localeCompare(b.title)
    );
}

export async function workbenchCalendarItems(
  start: Date,
  end: Date,
  filters: { type?: string; status?: string } = {}
) {
  const [items, planned] = await Promise.all([
    planningQuery({ start, end }),
    prisma.task.findMany({
      where: {
        status: { notIn: [...closedTaskStatuses] },
        startDate: { gte: start, lte: end }
      },
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        startDate: true,
        dueDate: true
      }
    })
  ]);
  return mergeCalendarEntries({
    items,
    planned: planned.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      priority: t.priority,
      startDate: dateOnly(t.startDate)!,
      dueDate: dateOnly(t.dueDate)
    })),
    filters
  });
}
