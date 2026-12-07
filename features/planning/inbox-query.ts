import { prisma } from "@/lib/prisma";
import { closedTaskStatuses } from "@/lib/domain/status";

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const closed = [...closedTaskStatuses];

/** Open tasks with neither a start nor a due date. Read-only and not yet wired to UI. */
export function inboxTaskRows() {
  return prisma.task.findMany({
    where: {
      status: { notIn: closed },
      startDate: null,
      dueDate: null
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, title: true, status: true, priority: true }
  });
}

/**
 * Open tasks due on the day, plus open tasks with no due date that start on
 * the day. Read-only; the caller decides how to label each placement.
 */
export function todayTaskRows(value: string) {
  const target = day(value);
  return prisma.task.findMany({
    where: {
      status: { notIn: closed },
      OR: [{ dueDate: target }, { dueDate: null, startDate: target }]
    },
    orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      title: true,
      status: true,
      priority: true,
      startDate: true,
      dueDate: true
    }
  });
}
