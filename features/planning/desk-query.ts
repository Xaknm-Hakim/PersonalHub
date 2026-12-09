import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { closedTaskStatuses } from "@/lib/domain/status";
import { addDays, dateOnly } from "@/lib/domain/dates";
import { planningQuery } from "./service";
import {
  buildDesk,
  weekStrip,
  type DeskCommitment,
  type DeskTask,
  type StripDay
} from "./desk";

const closed = [...closedTaskStatuses];
const at = (value: string) => new Date(`${value}T00:00:00.000Z`);
const BACKLOG_LIMIT = 60;

export type DeskFilters = {
  q?: string;
  priority?: string;
  backlogPage?: number;
};

const select = {
  id: true,
  title: true,
  status: true,
  priority: true,
  startDate: true,
  dueDate: true,
  project: { select: { title: true } }
} satisfies Prisma.TaskSelect;

type Row = Prisma.TaskGetPayload<{ select: typeof select }>;

const toTask = (row: Row): DeskTask => ({
  id: row.id,
  title: row.title,
  status: row.status,
  priority: row.priority,
  startDate: dateOnly(row.startDate),
  dueDate: dateOnly(row.dueDate),
  projectTitle: row.project?.title ?? null
});

/**
 * Everything the Planning Desk shows for one day. Read-only; the Workbench
 * projection is separate from the API and MCP planning output.
 */
export async function planningDeskData(
  day: string,
  today: string,
  weekDays: readonly string[],
  filters: DeskFilters = {}
) {
  const target = at(day);
  const backlogPage = Math.max(1, Math.floor(filters.backlogPage ?? 1));
  const taskFilter: Prisma.TaskWhereInput = {
    status: { notIn: closed },
    ...(filters.q
      ? { title: { contains: filters.q, mode: "insensitive" } }
      : {}),
    ...(filters.priority ? { priority: filters.priority } : {})
  };
  const weekStart = at(weekDays[0]);
  const weekEnd = at(weekDays[weekDays.length - 1]);
  const [
    backlogRows,
    backlogTotal,
    planned,
    due,
    week,
    dayItems,
    overdueItems,
    weekItems
  ] = await Promise.all([
    prisma.task.findMany({
      where: { ...taskFilter, startDate: null },
      orderBy: [
        { dueDate: { sort: "asc", nulls: "last" } },
        { createdAt: "desc" }
      ],
      skip: (backlogPage - 1) * BACKLOG_LIMIT,
      take: BACKLOG_LIMIT,
      select
    }),
    prisma.task.count({ where: { ...taskFilter, startDate: null } }),
    prisma.task.findMany({
      where: { ...taskFilter, startDate: target },
      select
    }),
    prisma.task.findMany({
      where: { ...taskFilter, dueDate: target },
      select
    }),
    prisma.task.findMany({
      where: {
        status: { notIn: closed },
        OR: [
          { startDate: { gte: weekStart, lte: weekEnd } },
          { dueDate: { gte: weekStart, lte: weekEnd } }
        ]
      },
      select: { id: true, startDate: true, dueDate: true }
    }),
    planningQuery({ start: target, end: target }),
    planningQuery({ end: addDays(at(today), -1) }),
    planningQuery({ start: weekStart, end: weekEnd })
  ]);
  const desk = buildDesk({
    day,
    today,
    backlog: backlogRows.map(toTask),
    planned: planned.map(toTask),
    due: due.map(toTask)
  });
  const commit = (e: (typeof dayItems)[number]): DeskCommitment => ({
    key: `${e.entity}-${e.id}`,
    entity: e.entity,
    inspectId: e.id.split(":")[0],
    title: e.title,
    status: e.status,
    priority: e.priority,
    date: e.date,
    kind: e.entity === "project" ? "target" : "deadline",
    overdue: e.overdue
  });
  const commitments = dayItems
    .filter(
      (e) =>
        e.entity !== "task" &&
        e.event !== "completed" &&
        !e.closed &&
        (!filters.priority || e.priority === filters.priority) &&
        (!filters.q || e.title.toLowerCase().includes(filters.q.toLowerCase()))
    )
    .map(commit);
  // Overdue tasks with no start date already sit in the backlog, flagged, so
  // only planned overdue tasks, assignments and project targets appear here.
  const backlogIds = new Set(desk.backlog.map((t) => t.id));
  const overdue = overdueItems
    .filter(
      (e) =>
        e.overdue &&
        e.event !== "completed" &&
        !(e.entity === "task" && (!e.startDate || backlogIds.has(e.id)))
    )
    .map(commit);
  const strip: StripDay[] = weekStrip({
    days: weekDays,
    tasks: week.map((t) => ({
      id: t.id,
      startDate: dateOnly(t.startDate),
      dueDate: dateOnly(t.dueDate)
    })),
    commitmentDates: weekItems
      .filter(
        (e) => e.entity !== "task" && e.event !== "completed" && !e.closed
      )
      .map((e) => e.date)
  });
  return {
    ...desk,
    commitments,
    overdue,
    strip,
    backlogTotal,
    backlogShown: desk.backlog.length,
    backlogPage,
    backlogPageSize: BACKLOG_LIMIT
  };
}
