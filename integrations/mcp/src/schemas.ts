import { z } from "zod";

/**
 * Response schemas. Objects are parsed with zod's default "strip" behaviour,
 * so only the fields listed here ever reach the MCP client, even if the API
 * later adds more. Planning `href` values (internal UI paths) are dropped.
 */

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const instant = z.string().datetime({ offset: true });
const nullableDate = dateOnly.nullable();

export const planningItem = z.object({
  id: z.string(),
  entity: z.enum(["task", "assignment", "project"]),
  event: z.enum(["due", "deadline", "target", "completed"]),
  title: z.string(),
  date: dateOnly,
  startDate: nullableDate,
  status: z.string(),
  priority: z.string(),
  closed: z.boolean(),
  overdue: z.boolean(),
  category: z.string().nullable()
});
export type PlanningItem = z.infer<typeof planningItem>;

export const todayResponse = z.object({
  today: z.array(planningItem),
  overdue: z.array(planningItem)
});
export const upcomingResponse = z.array(planningItem);

const tag = z.object({ id: z.string(), name: z.string() });

export const taskSummary = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  priority: z.string(),
  startDate: nullableDate,
  dueDate: nullableDate,
  completedAt: instant.nullable(),
  projectId: z.string().nullable(),
  tags: z.array(tag)
});

export const taskDetail = taskSummary.extend({
  description: z.string().nullable(),
  createdAt: instant,
  updatedAt: instant,
  project: z
    .object({ id: z.string(), title: z.string(), status: z.string() })
    .nullable()
});

export const projectProgress = z.object({
  totalTasks: z.number().int(),
  openTasks: z.number().int(),
  doneTasks: z.number().int(),
  cancelledTasks: z.number().int(),
  overdueTasks: z.number().int(),
  percentComplete: z.number().int().nullable()
});

export const projectSummary = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  type: z.string(),
  priority: z.string(),
  closed: z.boolean(),
  startDate: nullableDate,
  targetDate: nullableDate,
  completedAt: instant.nullable(),
  updatedAt: instant,
  progress: projectProgress
});

export const projectDetail = projectSummary.extend({
  createdAt: instant,
  description: z.string().nullable(),
  objective: z.string().nullable(),
  currentProgress: z.string().nullable(),
  nextAction: z.string().nullable(),
  techStack: z.string().nullable()
});

export const activityEvent = z.object({
  type: z.enum(["created", "completed"]),
  entity: z.enum(["task", "project", "assignment"]),
  entityId: z.string(),
  title: z.string(),
  occurredAt: instant
});

export const page = z.object({
  limit: z.number().int(),
  nextCursor: z.string().nullable()
});

export const dataOf = <T extends z.ZodType>(data: T) => z.object({ data });

export const listOf = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), page });

export const errorEnvelope = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional()
  })
});

/**
 * Activity is reconstructed from record timestamps, not an audit log. The API
 * states this in `meta`; it is forwarded so the agent sees it with the data.
 */
export const activityResponse = listOf(activityEvent).extend({
  meta: z
    .object({
      history: z.literal("reconstructed"),
      auditLog: z.literal(false)
    })
    .optional()
});
