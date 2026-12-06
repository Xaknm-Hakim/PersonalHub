import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolGroup } from "./config.js";
import { PersonalHubApiError, type PersonalHubClient } from "./client.js";
import {
  activityResponse,
  dataOf,
  listOf,
  projectDetail,
  projectSummary,
  taskDetail,
  taskSummary,
  todayResponse,
  upcomingResponse
} from "./schemas.js";

export const serverName = "personalhub";
export const serverVersion = "0.1.0";

const id = z
  .string()
  .trim()
  // Matches the API's own path-ID check (lib/http.ts assertValidId).
  .regex(/^[A-Za-z0-9_-]{1,191}$/, "Invalid PersonalHub ID.")
  .describe("PersonalHub record ID.");
const limit = (fallback: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(fallback)
    .describe(`Maximum number of results (1-50, default ${fallback}).`);
const cursor = z
  .string()
  .max(32)
  .optional()
  .describe("Opaque nextCursor from a previous call, to fetch the next page.");

// Every tool only reads data from PersonalHub.
const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
} as const;

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

async function run(action: () => Promise<unknown>): Promise<ToolResult> {
  try {
    const result = await action();
    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
    };
  } catch (error) {
    const message =
      error instanceof PersonalHubApiError
        ? `${error.code}: ${error.message}${
            error.fields ? ` ${JSON.stringify(error.fields)}` : ""
          }`
        : "INTERNAL_ERROR: The PersonalHub MCP adapter failed unexpectedly.";
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}

/** Registers only the tool groups enabled in configuration. */
export function createServer(
  client: PersonalHubClient,
  enabled: ReadonlySet<ToolGroup>
) {
  const server = new McpServer({ name: serverName, version: serverVersion });

  if (enabled.has("today"))
    server.registerTool(
      "get_today",
      {
        title: "Today's plan",
        description:
          "Open PersonalHub items due today plus overdue items. Items can be tasks, assignment deadlines, or project target dates. Dates are YYYY-MM-DD in the owner's time zone.",
        annotations: readOnly
      },
      () =>
        run(async () => (await client.get("today", dataOf(todayResponse))).data)
    );

  if (enabled.has("upcoming"))
    server.registerTool(
      "get_upcoming",
      {
        title: "Upcoming plan",
        description:
          "Open PersonalHub items due from tomorrow through the next seven days, in date order.",
        annotations: readOnly
      },
      () =>
        run(
          async () =>
            (await client.get("upcoming", dataOf(upcomingResponse))).data
        )
    );

  if (enabled.has("tasks")) {
    server.registerTool(
      "search_tasks",
      {
        title: "Search tasks",
        description:
          "Search PersonalHub tasks by text in the title or description, with optional status, priority, and project filters. Returns task summaries without descriptions; use get_task for details.",
        inputSchema: {
          query: z.string().trim().max(300).optional().describe("Search text."),
          status: z.enum(["todo", "doing", "done", "cancelled"]).optional(),
          priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
          projectId: id.optional(),
          limit: limit(20),
          cursor
        },
        annotations: readOnly
      },
      (input) =>
        run(() =>
          client.get("tasks", listOf(taskSummary), {
            q: input.query,
            status: input.status,
            priority: input.priority,
            projectId: input.projectId,
            limit: input.limit,
            cursor: input.cursor
          })
        )
    );
    server.registerTool(
      "get_task",
      {
        title: "Task details",
        description:
          "One PersonalHub task with its description, dates, tags, and project.",
        inputSchema: { id },
        annotations: readOnly
      },
      (input) =>
        run(
          async () =>
            (
              await client.get(
                `tasks/${encodeURIComponent(input.id)}`,
                dataOf(taskDetail)
              )
            ).data
        )
    );
  }

  if (enabled.has("projects")) {
    server.registerTool(
      "list_projects",
      {
        title: "List projects",
        description:
          "PersonalHub projects with status and task progress (open, done, overdue, percent complete), most recently updated first.",
        inputSchema: {
          status: z
            .enum([
              "planned",
              "developing",
              "active",
              "paused",
              "completed",
              "archived",
              "abandoned"
            ])
            .optional(),
          query: z.string().trim().max(300).optional().describe("Search text."),
          limit: limit(20),
          cursor
        },
        annotations: readOnly
      },
      (input) =>
        run(() =>
          client.get("projects", listOf(projectSummary), {
            status: input.status,
            q: input.query,
            limit: input.limit,
            cursor: input.cursor
          })
        )
    );
    server.registerTool(
      "get_project",
      {
        title: "Project details",
        description:
          "One PersonalHub project with its objective, current progress, next action, and task progress. Use search_tasks with projectId to list its tasks.",
        inputSchema: { id },
        annotations: readOnly
      },
      (input) =>
        run(
          async () =>
            (
              await client.get(
                `projects/${encodeURIComponent(input.id)}`,
                dataOf(projectDetail)
              )
            ).data
        )
    );
  }

  if (enabled.has("activity"))
    server.registerTool(
      "get_recent_activity",
      {
        title: "Recent activity",
        description:
          "Recently created and completed PersonalHub tasks, projects, and assignments, newest first. Reconstructed from record timestamps; this is NOT an audit log: edits, reopenings, and deletions are not included, and at most 1,000 events are reachable by paging.",
        inputSchema: {
          entity: z.enum(["task", "project", "assignment"]).optional(),
          since: z
            .string()
            .datetime({ offset: true })
            .optional()
            .describe("Only events at or after this ISO 8601 date-time."),
          limit: limit(20),
          cursor
        },
        annotations: readOnly
      },
      (input) =>
        run(() =>
          client.get("activity", activityResponse, {
            entity: input.entity,
            since: input.since,
            limit: input.limit,
            cursor: input.cursor
          })
        )
    );

  return server;
}
