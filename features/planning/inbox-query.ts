import { prisma } from "@/lib/prisma";
import { closedTaskStatuses } from "@/lib/domain/status";
import { dateOnly } from "@/lib/domain/dates";
import { todayPlacement, type TodayPlacement } from "./inbox";

const closed = [...closedTaskStatuses];
/** Date-only values are stored at UTC midnight, the same convention as the rest of the app. */
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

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
 * Open tasks that are due on the day or start on it. Each task is returned at
 * most once, with its placement: "due" wins over "planned". Read-only.
 */
export async function todayTaskRows(value: string): Promise<
  Array<{
    id: string;
    title: string;
    status: string;
    priority: string;
    startDate: string | null;
    dueDate: string | null;
    placement: TodayPlacement;
  }>
> {
  const target = day(value);
  const rows = await prisma.task.findMany({
    where: {
      status: { notIn: closed },
      OR: [{ dueDate: target }, { startDate: target }]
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
  return rows.flatMap((row) => {
    const dates = {
      status: row.status,
      startDate: dateOnly(row.startDate),
      dueDate: dateOnly(row.dueDate)
    };
    const placement = todayPlacement(dates, value);
    if (!placement) return [];
    return [{ ...row, ...dates, placement }];
  });
}
