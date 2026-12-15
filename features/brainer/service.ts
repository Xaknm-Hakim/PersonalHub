import { prisma } from "@/lib/prisma";
import { todayDateOnly } from "@/lib/domain/dates";
import {
  bucketStatus,
  type BrainerItem,
  type BrainerKind
} from "@/lib/brainer";

const dateKey = (value: Date | null | undefined) =>
  value ? value.toISOString().slice(0, 10) : null;

/**
 * Open and recently closed tasks and assignments for the Brainer page. Every
 * record is returned, including older completed items: the 14-day hiding rule
 * is applied in the UI only, so the API keeps returning everything.
 */
export async function loadBrainerData(now = new Date()) {
  const [tasks, assignments] = await Promise.all([
    prisma.task.findMany({
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        dueDate: true,
        completedAt: true,
        tags: { select: { name: true } }
      },
      orderBy: { updatedAt: "desc" }
    }),
    prisma.assignment.findMany({
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        deadline: true,
        completedAt: true,
        tags: { select: { name: true } }
      },
      orderBy: { updatedAt: "desc" }
    })
  ]);

  const items: BrainerItem[] = [
    ...tasks.map((task) => toItem("task", task)),
    ...assignments.map((assignment) =>
      toItem("assignment", {
        ...assignment,
        dueDate: assignment.deadline
      })
    )
  ];

  return {
    items,
    today: dateKey(todayDateOnly(now)) as string
  };
}

function toItem(
  kind: BrainerKind,
  record: {
    id: string;
    title: string;
    status: string;
    priority: string;
    dueDate: Date | null;
    completedAt: Date | null;
    tags: { name: string }[];
  }
): BrainerItem {
  return {
    id: record.id,
    kind,
    title: record.title,
    rawStatus: record.status,
    status: bucketStatus(kind, record.status),
    priority: record.priority,
    dueDate: dateKey(record.dueDate),
    completedDate: dateKey(record.completedAt),
    tags: record.tags.map((tag) => tag.name)
  };
}

/**
 * Writes priority only. The due date and status are never touched by a drag.
 * Database triggers record the calendar change in the same transaction.
 */
export async function setBrainerPriority(
  kind: BrainerKind,
  id: string,
  priority: string
) {
  if (kind === "task") {
    await prisma.task.update({ where: { id }, data: { priority } });
  } else {
    await prisma.assignment.update({ where: { id }, data: { priority } });
  }
}
