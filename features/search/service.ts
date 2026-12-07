import { prisma } from "@/lib/prisma";
import { dateOnly } from "@/lib/domain/dates";
import {
  PER_TYPE_LIMIT,
  actionsFor,
  assignmentContext,
  capResults,
  hitHref,
  noteContext,
  projectContext,
  taskContext,
  type SearchHit
} from "@/lib/search";

/**
 * Cross-entity search for the command palette. One bounded query per type
 * (PER_TYPE_LIMIT rows, only the columns shown), so the browser never receives
 * the database. The query must already be normalized by normalizeSearchQuery.
 */
export async function searchWorkspace(query: string): Promise<SearchHit[]> {
  const match = { contains: query, mode: "insensitive" as const };
  const [tasks, assignments, projects, notes] = await Promise.all([
    prisma.task.findMany({
      where: { OR: [{ title: match }, { description: match }] },
      select: {
        id: true,
        title: true,
        status: true,
        startDate: true,
        dueDate: true,
        project: { select: { title: true } }
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: PER_TYPE_LIMIT
    }),
    prisma.assignment.findMany({
      where: {
        OR: [
          { title: match },
          { courseCode: match },
          { courseName: match },
          { description: match }
        ]
      },
      select: {
        id: true,
        title: true,
        courseCode: true,
        status: true,
        deadline: true
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: PER_TYPE_LIMIT
    }),
    prisma.project.findMany({
      where: { OR: [{ title: match }, { description: match }] },
      select: { id: true, title: true, status: true, type: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: PER_TYPE_LIMIT
    }),
    prisma.note.findMany({
      where: { OR: [{ title: match }, { body: match }] },
      select: {
        id: true,
        title: true,
        body: true,
        project: { select: { title: true } }
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: PER_TYPE_LIMIT
    })
  ]);
  return capResults({
    task: tasks.map((t) => ({
      id: t.id,
      type: "task" as const,
      title: t.title,
      context: taskContext({
        status: t.status,
        startDate: dateOnly(t.startDate),
        dueDate: dateOnly(t.dueDate),
        project: t.project?.title ?? null
      }),
      href: hitHref("task", t.id),
      actions: actionsFor("task", t.status)
    })),
    assignment: assignments.map((a) => ({
      id: a.id,
      type: "assignment" as const,
      title: a.title,
      context: assignmentContext({
        courseCode: a.courseCode,
        status: a.status,
        deadline: dateOnly(a.deadline)
      }),
      href: hitHref("assignment", a.id),
      actions: actionsFor("assignment")
    })),
    project: projects.map((p) => ({
      id: p.id,
      type: "project" as const,
      title: p.title,
      context: projectContext(p),
      href: hitHref("project", p.id),
      actions: actionsFor("project")
    })),
    note: notes.map((n) => ({
      id: n.id,
      type: "note" as const,
      title: n.title,
      context: noteContext({ project: n.project?.title ?? null, body: n.body }),
      href: hitHref("note", n.id),
      actions: actionsFor("note")
    }))
  });
}
