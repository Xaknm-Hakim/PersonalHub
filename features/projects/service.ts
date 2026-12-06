import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  dateOnly,
  parseDateOnly,
  todayDateOnly,
  ValidationError
} from "@/lib/domain/dates";
import {
  closedTaskStatuses,
  isProjectClosed,
  priorities,
  projectStatuses,
  projectTypes
} from "@/lib/domain/status";
import { httpUrl, id, parse, validationError } from "@/lib/domain/validation";
const required = z.string().trim().min(1, "Required");
const optional = z
  .string()
  .trim()
  .max(10000)
  .optional()
  .nullable()
  .transform((v) => v || null);
const url = httpUrl
  .nullable()
  .optional()
  .transform((value) => value || null);
const schema = z
  .object({
    title: required.max(300),
    description: optional,
    status: z.enum(projectStatuses).default("planned"),
    type: z.enum(projectTypes).default("other"),
    priority: z.enum(priorities).default("medium"),
    startDate: z.string().optional().nullable(),
    targetDate: z.string().optional().nullable(),
    completedAt: z.string().optional().nullable(),
    repositoryUrl: url,
    localPath: optional,
    liveUrl: url,
    techStack: optional,
    objective: optional,
    currentProgress: optional,
    nextAction: optional,
    lessonsLearned: optional
  })
  .strict();
export type ProjectInput = z.input<typeof schema>;
export function validateProjectInput(input: unknown) {
  const r = schema.safeParse(input);
  if (!r.success) throw validationError(r.error);
  const startDate = parseDateOnly(r.data.startDate, "startDate"),
    targetDate = parseDateOnly(r.data.targetDate, "targetDate"),
    completedAt = parseDateOnly(r.data.completedAt, "completedAt");
  if (startDate && targetDate && startDate > targetDate)
    throw new ValidationError({
      targetDate: "Target date cannot be before start date."
    });
  if (r.data.status === "completed" && !completedAt)
    throw new ValidationError({
      completedAt: "Completed projects require a completion date."
    });
  return { ...r.data, startDate, targetDate, completedAt };
}
export const createProject = (input: unknown) =>
  prisma.project.create({ data: validateProjectInput(input) });
export async function updateProject(idValue: string, input: unknown) {
  const safeId = parse(id, idValue);
  if (!(await prisma.project.count({ where: { id: safeId } }))) return null;
  return prisma.project.update({
    where: { id: safeId },
    data: validateProjectInput(input)
  });
}
export async function deleteProject(idValue: string) {
  const safeId = parse(id, idValue);
  const p = await prisma.project.findUnique({ where: { id: safeId } });
  if (!p) return null;
  await prisma.project.delete({ where: { id: safeId } });
  return p;
}
export async function findProjects(
  filters: {
    status?: string;
    type?: string;
    priority?: string;
    q?: string;
    sort?: string;
  } = {}
) {
  const orderBy =
    filters.sort === "title"
      ? { title: "asc" as const }
      : filters.sort === "start_date"
        ? { startDate: "asc" as const }
        : filters.sort === "target_date"
          ? { targetDate: "asc" as const }
          : { updatedAt: "desc" as const };
  return prisma.project.findMany({
    where: {
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.type ? { type: filters.type } : {}),
      ...(filters.priority ? { priority: filters.priority } : {}),
      ...(filters.q
        ? {
            OR: [
              { title: { contains: filters.q, mode: "insensitive" } },
              { description: { contains: filters.q, mode: "insensitive" } },
              { nextAction: { contains: filters.q, mode: "insensitive" } }
            ]
          }
        : {})
    },
    include: {
      tasks: { include: { tags: true }, orderBy: { dueDate: "asc" } },
      notes: true
    },
    orderBy
  });
}
export const projectById = (idValue: string) =>
  prisma.project.findUnique({
    where: { id: parse(id, idValue) },
    include: { tasks: { include: { tags: true } }, notes: true }
  });
export const projectDateDto = (project: {
  id: string;
  title: string;
  status: string;
  startDate: Date | null;
  targetDate: Date | null;
  completedAt: Date | null;
}) => ({
  id: project.id,
  title: project.title,
  status: project.status,
  startDate: project.startDate?.toISOString().slice(0, 10) ?? null,
  targetDate: project.targetDate?.toISOString().slice(0, 10) ?? null,
  completedAt: project.completedAt?.toISOString() ?? null
});

// ---------------------------------------------------------------------------
// Read-only API (v1) projections. These deliberately omit `localPath` (a path
// on the owner's machine) and `lessonsLearned` (private reflection text).

export type ProjectApiFilters = {
  status?: string;
  type?: string;
  priority?: string;
  q?: string;
};

export type ProjectProgress = {
  totalTasks: number;
  openTasks: number;
  doneTasks: number;
  cancelledTasks: number;
  overdueTasks: number;
  /** done / (total - cancelled), as a whole percentage; null when no counted tasks. */
  percentComplete: number | null;
};

function projectApiWhere(filters: ProjectApiFilters): Prisma.ProjectWhereInput {
  return {
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.type ? { type: filters.type } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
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

/** Fetches `limit + 1` projects from `offset`, most recently updated first. */
export function findProjectsPage(
  filters: ProjectApiFilters,
  offset: number,
  limit: number
) {
  return prisma.project.findMany({
    where: projectApiWhere(filters),
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    skip: offset,
    take: limit + 1
  });
}

export async function projectProgress(
  projectIds: string[],
  today: Date = todayDateOnly()
) {
  const progress = new Map<string, ProjectProgress>();
  for (const projectId of projectIds)
    progress.set(projectId, {
      totalTasks: 0,
      openTasks: 0,
      doneTasks: 0,
      cancelledTasks: 0,
      overdueTasks: 0,
      percentComplete: null
    });
  if (!projectIds.length) return progress;
  const [byStatus, overdue] = await Promise.all([
    prisma.task.groupBy({
      by: ["projectId", "status"],
      where: { projectId: { in: projectIds } },
      _count: { _all: true }
    }),
    prisma.task.groupBy({
      by: ["projectId"],
      where: {
        projectId: { in: projectIds },
        status: { notIn: [...closedTaskStatuses] },
        dueDate: { lt: today }
      },
      _count: { _all: true }
    })
  ]);
  for (const row of byStatus) {
    const entry = row.projectId && progress.get(row.projectId);
    if (!entry) continue;
    const count = row._count._all;
    entry.totalTasks += count;
    if (row.status === "done") entry.doneTasks += count;
    else if (row.status === "cancelled") entry.cancelledTasks += count;
    else entry.openTasks += count;
  }
  for (const row of overdue) {
    const entry = row.projectId && progress.get(row.projectId);
    if (entry) entry.overdueTasks = row._count._all;
  }
  for (const entry of progress.values()) {
    const counted = entry.totalTasks - entry.cancelledTasks;
    entry.percentComplete = counted
      ? Math.round((entry.doneTasks / counted) * 100)
      : null;
  }
  return progress;
}

type ProjectRow = {
  id: string;
  title: string;
  status: string;
  type: string;
  priority: string;
  startDate: Date | null;
  targetDate: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  description: string | null;
  objective: string | null;
  currentProgress: string | null;
  nextAction: string | null;
  techStack: string | null;
  repositoryUrl: string | null;
  liveUrl: string | null;
};

export const projectSummaryDto = (
  project: ProjectRow,
  progress: ProjectProgress
) => ({
  id: project.id,
  title: project.title,
  status: project.status,
  type: project.type,
  priority: project.priority,
  closed: isProjectClosed(project.status),
  startDate: dateOnly(project.startDate),
  targetDate: dateOnly(project.targetDate),
  completedAt: project.completedAt?.toISOString() ?? null,
  updatedAt: project.updatedAt.toISOString(),
  progress
});

export const projectDetailDto = (
  project: ProjectRow,
  progress: ProjectProgress
) => ({
  ...projectSummaryDto(project, progress),
  createdAt: project.createdAt.toISOString(),
  description: project.description,
  objective: project.objective,
  currentProgress: project.currentProgress,
  nextAction: project.nextAction,
  techStack: project.techStack,
  repositoryUrl: project.repositoryUrl,
  liveUrl: project.liveUrl
});

export const projectRecord = (idValue: string) =>
  prisma.project.findUnique({ where: { id: parse(id, idValue) } });
