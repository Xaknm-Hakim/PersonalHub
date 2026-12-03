import { prisma } from "@/lib/prisma";

/**
 * RECONSTRUCTED activity history. This is NOT an audit log.
 *
 * PersonalHub has no audit or event table. This feed is rebuilt on every
 * request from the `createdAt` and `completedAt` columns of tasks, projects,
 * and assignments. Consequences:
 *
 * - Only "created" and "completed" are visible. Edits, status changes other
 *   than completion, reopenings, and deletions leave no trace.
 * - Deleting a record removes its past events from the feed.
 * - Reopening a completed task clears `completedAt`, which removes its
 *   "completed" event; completing it again shows only the latest time.
 * - Timestamps can be changed by later edits, so the feed is not tamper-evident.
 *
 * Notes are excluded on purpose: their titles are often private free text.
 * Every response carries `activityMeta` so clients cannot mistake it for an
 * audit trail.
 */
export const activityMeta = {
  history: "reconstructed",
  auditLog: false,
  derivedFrom: ["createdAt", "completedAt"],
  eventTypes: ["created", "completed"]
} as const;

export type ActivityEntity = "task" | "project" | "assignment";
export type ActivityType = "created" | "completed";
export type ActivityEvent = {
  id: string;
  type: ActivityType;
  entity: ActivityEntity;
  entityId: string;
  title: string;
  occurredAt: string;
};

type Source = {
  id: string;
  title: string;
  createdAt: Date;
  completedAt: Date | null;
};

function events(entity: ActivityEntity, rows: Source[], type: ActivityType) {
  return rows.flatMap((row) => {
    const at = type === "created" ? row.createdAt : row.completedAt;
    return at
      ? [
          {
            id: `${entity}:${row.id}:${type}`,
            type,
            entity,
            entityId: row.id,
            title: row.title,
            occurredAt: at.toISOString(),
            at
          }
        ]
      : [];
  });
}

/**
 * Returns up to `limit + 1` events after skipping `offset`, newest first. Each
 * source is read with `take: offset + limit + 1`, which is enough to merge the
 * requested window exactly; offsets are capped by the pagination helper.
 */
export async function activityFeed({
  offset,
  limit,
  since,
  entity
}: {
  offset: number;
  limit: number;
  since?: Date;
  entity?: ActivityEntity;
}): Promise<ActivityEvent[]> {
  const take = offset + limit + 1;
  const select = { id: true, title: true, createdAt: true, completedAt: true };
  const created = since ? { createdAt: { gte: since } } : {};
  const completed = { completedAt: since ? { gte: since } : { not: null } };
  const wants = (name: ActivityEntity) => !entity || entity === name;
  const none = Promise.resolve([] as Source[]);
  const [
    tasksCreated,
    tasksCompleted,
    projectsCreated,
    projectsCompleted,
    assignmentsCreated,
    assignmentsCompleted
  ] = await Promise.all([
    wants("task")
      ? prisma.task.findMany({
          where: created,
          select,
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          take
        })
      : none,
    wants("task")
      ? prisma.task.findMany({
          where: completed,
          select,
          orderBy: [{ completedAt: "desc" }, { id: "asc" }],
          take
        })
      : none,
    wants("project")
      ? prisma.project.findMany({
          where: created,
          select,
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          take
        })
      : none,
    wants("project")
      ? prisma.project.findMany({
          where: completed,
          select,
          orderBy: [{ completedAt: "desc" }, { id: "asc" }],
          take
        })
      : none,
    wants("assignment")
      ? prisma.assignment.findMany({
          where: created,
          select,
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          take
        })
      : none,
    wants("assignment")
      ? prisma.assignment.findMany({
          where: completed,
          select,
          orderBy: [{ completedAt: "desc" }, { id: "asc" }],
          take
        })
      : none
  ]);
  return [
    ...events("task", tasksCreated, "created"),
    ...events("task", tasksCompleted, "completed"),
    ...events("project", projectsCreated, "created"),
    ...events("project", projectsCompleted, "completed"),
    ...events("assignment", assignmentsCreated, "created"),
    ...events("assignment", assignmentsCompleted, "completed")
  ]
    .sort(
      (left, right) =>
        right.at.getTime() - left.at.getTime() ||
        (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
    )
    .slice(offset, offset + limit + 1)
    .map((event) => ({
      id: event.id,
      type: event.type,
      entity: event.entity,
      entityId: event.entityId,
      title: event.title,
      occurredAt: event.occurredAt
    }));
}
