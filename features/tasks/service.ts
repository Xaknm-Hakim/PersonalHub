import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  addDays,
  dateOnly,
  parseDateOnly,
  todayDateOnly,
  ValidationError
} from "@/lib/domain/dates";
import { id, parse, tagIds } from "@/lib/domain/validation";
import { priorities, taskStatuses } from "@/lib/domain/status";
import { makeUndoRecord, type UndoRecord } from "@/lib/undo";

const text = z.string().trim().min(1, "Required");
const optionalText = z
  .string()
  .trim()
  .max(10000)
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v || null));
const fields = {
  title: text.max(300),
  description: optionalText,
  status: z.enum(taskStatuses).optional(),
  priority: z.enum(priorities).optional(),
  dueDate: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(),
  projectId: id.nullable().optional(),
  tagIds: tagIds.optional()
};
const createSchema = z.object(fields).strict();
const patchSchema = z.object(fields).partial().strict();
export type TaskInput = z.input<typeof createSchema>;
export type TaskPatch = z.input<typeof patchSchema>;
function normalize(input: unknown, patch = false) {
  const data = parse(patch ? patchSchema : createSchema, input) as Record<
    string,
    unknown
  >;
  const result: Record<string, unknown> = { ...data };
  if (!patch || "status" in result) result.status ??= "todo";
  if (!patch || "priority" in result) result.priority ??= "medium";
  if (!patch || "startDate" in result)
    result.startDate = parseDateOnly(result.startDate, "startDate");
  if (!patch || "dueDate" in result)
    result.dueDate = parseDateOnly(result.dueDate, "dueDate");
  if (
    result.startDate instanceof Date &&
    result.dueDate instanceof Date &&
    result.startDate > result.dueDate
  )
    throw new ValidationError({
      dueDate: "Due date cannot be before start date."
    });
  if ("projectId" in result) result.projectId = result.projectId || null;
  return result as {
    title?: string;
    description?: string | null;
    status?: string;
    priority?: string;
    startDate?: Date | null;
    dueDate?: Date | null;
    projectId?: string | null;
    tagIds?: string[];
  };
}
export const validateTaskInput = (input: unknown) => normalize(input);
async function relations(
  client: Prisma.TransactionClient,
  projectId: string | null | undefined,
  ids: string[] | undefined
) {
  if (projectId && !(await client.project.count({ where: { id: projectId } })))
    throw new ValidationError({ projectId: "Project was not found." });
  if (
    ids &&
    ids.length &&
    (await client.tag.count({ where: { id: { in: ids } } })) !== ids.length
  )
    throw new ValidationError({ tagIds: "One or more tags were not found." });
}
export async function captureTask(input: unknown) {
  const body = parse(
    z
      .object({
        title: text.max(300),
        dueDate: z.string().nullable().optional()
      })
      .strict(),
    input
  );
  return createTask({ ...body, status: "todo", priority: "medium" });
}
export async function createTask(input: unknown) {
  const data = normalize(input);
  const { tagIds: ids = [], projectId, ...task } = data;
  return prisma.$transaction(async (tx) => {
    await relations(tx, projectId, ids);
    const createData: Prisma.TaskCreateInput = {
      title: task.title!,
      ...(task.description !== undefined
        ? { description: task.description }
        : {}),
      status: task.status!,
      priority: task.priority!,
      startDate: task.startDate,
      dueDate: task.dueDate,
      completedAt: task.status === "done" ? new Date() : null,
      ...(projectId ? { project: { connect: { id: projectId } } } : {}),
      tags: { connect: ids.map((tagId) => ({ id: tagId })) }
    };
    return tx.task.create({
      data: createData,
      include: { tags: true, project: true }
    });
  });
}
/**
 * Takes a row lock on the task for the rest of the transaction. Date edits and
 * planning both read the start and due dates before they write, so they must
 * run one after the other, or a plan could land between an edit's check and
 * its write and leave the start date after the deadline.
 */
export async function lockTask(tx: Prisma.TransactionClient, safeId: string) {
  await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${safeId} FOR UPDATE`;
}

async function updateTaskIn(
  tx: Prisma.TransactionClient,
  safeId: string,
  patch: ReturnType<typeof normalize>
) {
  await lockTask(tx, safeId);
  const existing = await tx.task.findUnique({ where: { id: safeId } });
  if (!existing) return null;
  const startDate =
    patch.startDate === undefined ? existing.startDate : patch.startDate;
  const dueDate =
    patch.dueDate === undefined ? existing.dueDate : patch.dueDate;
  if (startDate && dueDate && startDate > dueDate)
    throw new ValidationError({
      dueDate: "Due date cannot be before start date."
    });
  await relations(tx, patch.projectId, patch.tagIds);
  const { tagIds: ids, ...data } = patch;
  const status = data.status ?? existing.status;
  const completion =
    data.status === undefined
      ? existing.completedAt
      : status === "done"
        ? existing.status === "done"
          ? existing.completedAt
          : new Date()
        : null;
  const item = await tx.task.update({
    where: { id: safeId },
    data: {
      ...data,
      completedAt: completion,
      ...(ids === undefined
        ? {}
        : { tags: { set: ids.map((tagId) => ({ id: tagId })) } })
    },
    include: { tags: true, project: true }
  });
  return { item, existing };
}
export async function updateTask(idValue: string, input: unknown) {
  const safeId = parse(id, idValue);
  const patch = normalize(input, true);
  return prisma.$transaction(
    async (tx) => (await updateTaskIn(tx, safeId, patch))?.item ?? null
  );
}
type UndoableRow = {
  title: string;
  status: string;
  priority: string;
  startDate: Date | null;
  dueDate: Date | null;
  completedAt: Date | null;
};
/**
 * Builds the undo record for an edit from the rows before and after it. Only
 * undoable fields are recorded, and completedAt travels with a status change.
 * Returns null when no undoable field changed (for example a description-only
 * edit), because there is then nothing the undo path could restore.
 */
export function editUndoRecord(
  idValue: string,
  before: UndoableRow,
  after: UndoableRow
): UndoRecord | null {
  const iso = (value: Date | null) => (value ? value.toISOString() : null);
  const was: Record<string, string | null> = {};
  const now: Record<string, string | null> = {};
  let planningOnly = true;
  const track = (
    field: string,
    a: string | null,
    b: string | null,
    planning: boolean
  ) => {
    if (a === b) return;
    was[field] = a;
    now[field] = b;
    if (!planning) planningOnly = false;
  };
  track("title", before.title, after.title, false);
  track("priority", before.priority, after.priority, false);
  track(
    "startDate",
    dateOnly(before.startDate),
    dateOnly(after.startDate),
    true
  );
  track("dueDate", dateOnly(before.dueDate), dateOnly(after.dueDate), true);
  if (before.status !== after.status) {
    track("status", before.status, after.status, false);
    was.completedAt = iso(before.completedAt);
    now.completedAt = iso(after.completedAt);
  }
  if (!Object.keys(was).length) return null;
  try {
    return makeUndoRecord(planningOnly ? "plan" : "edit", idValue, was, now);
  } catch {
    return null;
  }
}
/** updateTask plus an undo record derived from the persisted rows in one transaction. */
export async function updateTaskWithUndo(idValue: string, input: unknown) {
  const safeId = parse(id, idValue);
  const patch = normalize(input, true);
  return prisma.$transaction(async (tx) => {
    const before = await tx.task.findUnique({
      where: { id: safeId },
      select: { tags: { select: { id: true } } }
    });
    const result = await updateTaskIn(tx, safeId, patch);
    if (!result) return null;
    // Undo restores only title, status, priority and the two dates. Other changed
    // fields are reported so the UI never presents the edit as fully reversible.
    const notRestored: string[] = [];
    if (result.existing.description !== result.item.description)
      notRestored.push("description");
    if (result.existing.projectId !== result.item.projectId)
      notRestored.push("project");
    const tagsBefore = (before?.tags ?? [])
      .map((t) => t.id)
      .sort()
      .join(",");
    if (
      patch.tagIds !== undefined &&
      tagsBefore !== [...new Set(patch.tagIds)].sort().join(",")
    )
      notRestored.push("tags");
    return {
      item: result.item,
      undo: editUndoRecord(safeId, result.existing, result.item),
      notRestored
    };
  });
}
/**
 * Reopens a closed task (done or cancelled) to "todo", clearing completedAt,
 * and returns the undo record. An open task is returned without a record.
 */
export async function reopenTaskWithUndo(idValue: string) {
  const safeId = parse(id, idValue);
  return prisma.$transaction(async (tx) => {
    const old = await tx.task.findUnique({ where: { id: safeId } });
    if (!old) return null;
    if (old.status !== "done" && old.status !== "cancelled")
      return { item: old, undo: null as UndoRecord | null };
    const item = await tx.task.update({
      where: { id: safeId },
      data: { status: "todo", completedAt: null }
    });
    let undo: UndoRecord | null = null;
    try {
      undo = makeUndoRecord(
        "reopen",
        safeId,
        {
          status: old.status,
          completedAt: old.completedAt?.toISOString() ?? null
        },
        { status: item.status, completedAt: null }
      );
    } catch {
      // A row whose before-state is not a valid undo state is reopened without one.
    }
    return { item, undo };
  });
}
export async function completeTask(idValue: string) {
  const safeId = parse(id, idValue);
  return prisma.$transaction(async (tx) => {
    const item = await tx.task.findUnique({
      where: { id: safeId },
      include: { tags: true, project: true }
    });
    if (!item) return null;
    if (item.status === "done") return item;
    return tx.task.update({
      where: { id: safeId },
      data: { status: "done", completedAt: new Date() },
      include: { tags: true, project: true }
    });
  });
}
/**
 * Completes a task and returns the undo record derived from the persisted row,
 * so the "before" values are never supplied by the browser. An already closed
 * task is returned without a record, because there is nothing to undo.
 */
export async function completeTaskWithUndo(idValue: string): Promise<{
  item: Awaited<ReturnType<typeof completeTask>>;
  undo: UndoRecord | null;
} | null> {
  const safeId = parse(id, idValue);
  return prisma.$transaction(async (tx) => {
    const old = await tx.task.findUnique({
      where: { id: safeId },
      include: { tags: true, project: true }
    });
    if (!old) return null;
    if (old.status === "done") return { item: old, undo: null };
    const item = await tx.task.update({
      where: { id: safeId },
      data: { status: "done", completedAt: new Date() },
      include: { tags: true, project: true }
    });
    const undo = makeUndoRecord(
      "complete",
      safeId,
      {
        status: old.status,
        completedAt: old.completedAt?.toISOString() ?? null
      },
      {
        status: item.status,
        completedAt: item.completedAt?.toISOString() ?? null
      }
    );
    return { item, undo };
  });
}
export async function deleteTask(idValue: string) {
  const safeId = parse(id, idValue);
  const item = await prisma.task.findUnique({ where: { id: safeId } });
  if (!item) return null;
  await prisma.task.delete({ where: { id: safeId } });
  return item;
}
export type TaskFilters = {
  status?: string;
  priority?: string;
  q?: string;
  tagId?: string;
  projectId?: string;
};
function taskWhere(filters: TaskFilters): Prisma.TaskWhereInput {
  return {
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
    ...(filters.tagId ? { tags: { some: { id: filters.tagId } } } : {}),
    ...(filters.projectId ? { projectId: filters.projectId } : {}),
    ...(filters.q
      ? {
          OR: [
            { title: { contains: filters.q, mode: "insensitive" } },
            { description: { contains: filters.q, mode: "insensitive" } }
          ]
        }
      : {})
  };
}
// `id` is the final tiebreaker so offset pages are deterministic.
const taskListOrder: Prisma.TaskOrderByWithRelationInput[] = [
  { dueDate: "asc" },
  { createdAt: "desc" },
  { id: "asc" }
];
export async function findTasks(filters: TaskFilters = {}) {
  return prisma.task.findMany({
    where: taskWhere(filters),
    include: { tags: true, project: true },
    orderBy: taskListOrder
  });
}
/** Fetches `limit + 1` rows from `offset` so the caller can detect a next page. */
export async function findTasksPage(
  filters: TaskFilters,
  offset: number,
  limit: number
) {
  return prisma.task.findMany({
    where: taskWhere(filters),
    include: { tags: true, project: true },
    orderBy: taskListOrder,
    skip: offset,
    take: limit + 1
  });
}
/**
 * API task detail projection: only the columns and relations `taskDetailDto`
 * returns. Linked notes are never loaded, and the project relation is limited
 * to id, title, and status.
 */
export const taskDetailSelect = {
  id: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  startDate: true,
  dueDate: true,
  completedAt: true,
  projectId: true,
  createdAt: true,
  updatedAt: true,
  tags: { select: { id: true, name: true, color: true } },
  project: { select: { id: true, title: true, status: true } }
} satisfies Prisma.TaskSelect;
export async function taskDetailById(idValue: string) {
  return prisma.task.findUnique({
    where: { id: parse(id, idValue) },
    select: taskDetailSelect
  });
}
export async function taskById(idValue: string) {
  return prisma.task.findUnique({
    where: { id: parse(id, idValue) },
    include: { tags: true, project: true, notes: true }
  });
}
export async function todayAndUpcoming(now = new Date()) {
  const today = todayDateOnly(now);
  const end = addDays(today, 7);
  const open = { notIn: ["done", "cancelled"] };
  return {
    today: await prisma.task.findMany({
      where: { dueDate: today, status: open },
      include: { tags: true, project: true }
    }),
    upcoming: await prisma.task.findMany({
      where: { dueDate: { gt: today, lte: end }, status: open },
      include: { tags: true, project: true },
      orderBy: { dueDate: "asc" }
    }),
    overdue: await prisma.task.findMany({
      where: { dueDate: { lt: today }, status: open },
      include: { tags: true, project: true },
      orderBy: { dueDate: "asc" }
    })
  };
}
export const taskDto = (
  task: {
    id: string;
    title: string;
    description: string | null;
    status: string;
    priority: string;
    startDate: Date | null;
    dueDate: Date | null;
    completedAt: Date | null;
    projectId: string | null;
    tags: { id: string; name: string; color: string | null }[];
  } | null
) =>
  task && {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    startDate: dateOnly(task.startDate),
    dueDate: dateOnly(task.dueDate),
    completedAt: task.completedAt?.toISOString() ?? null,
    projectId: task.projectId,
    tags: task.tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      color: tag.color
    }))
  };

/** Single-task read DTO: the list DTO plus timestamps and a minimal project reference. */
export const taskDetailDto = (task: {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  startDate: Date | null;
  dueDate: Date | null;
  completedAt: Date | null;
  projectId: string | null;
  createdAt: Date;
  updatedAt: Date;
  tags: { id: string; name: string; color: string | null }[];
  project: { id: string; title: string; status: string } | null;
}) => ({
  ...taskDto(task)!,
  createdAt: task.createdAt.toISOString(),
  updatedAt: task.updatedAt.toISOString(),
  project: task.project
    ? {
        id: task.project.id,
        title: task.project.title,
        status: task.project.status
      }
    : null
});
