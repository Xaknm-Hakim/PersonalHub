import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PersonalHubClient } from "../src/client.js";
import { toolGroups, type ToolGroup } from "../src/config.js";
import { createServer } from "../src/server.js";
import { json, planning, project, task, token } from "./fixtures.js";

const routes: Record<string, () => Response> = {
  "/api/v1/today": () => json({ data: { today: [planning], overdue: [] } }),
  "/api/v1/upcoming": () => json({ data: [planning] }),
  "/api/v1/tasks": () =>
    json({ data: [task], page: { limit: 20, nextCursor: null } }),
  "/api/v1/tasks/task-1": () =>
    json({
      data: {
        ...task,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-02T00:00:00.000Z",
        project: {
          id: "project-1",
          title: "Synthetic project",
          status: "active"
        }
      }
    }),
  "/api/v1/projects": () =>
    json({ data: [project], page: { limit: 20, nextCursor: null } }),
  "/api/v1/activity": () =>
    json({
      data: [
        {
          id: "task:task-1:created",
          type: "created",
          entity: "task",
          entityId: "task-1",
          title: "Synthetic task",
          occurredAt: "2026-12-01T00:00:00.000Z"
        }
      ],
      page: { limit: 20, nextCursor: null },
      meta: {
        history: "reconstructed",
        auditLog: false,
        derivedFrom: ["createdAt", "completedAt"],
        eventTypes: ["created", "completed"]
      }
    })
};

async function connect(groups: ToolGroup[]) {
  const fetchMock = vi.fn(async (url: URL) => {
    const route = routes[url.pathname];
    return route
      ? route()
      : json({ error: { code: "NOT_FOUND", message: "missing" } }, 404);
  });
  const api = new PersonalHubClient(
    {
      baseUrl: new URL("https://hub.example.test/api/v1/"),
      token,
      timeoutMs: 1000
    },
    fetchMock as unknown as typeof fetch
  );
  const server = createServer(api, new Set(groups));
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport)
  ]);
  return { client, fetchMock };
}

const text = (result: unknown) =>
  (result as { content: { text: string }[] }).content[0].text;

describe("PersonalHub MCP server", () => {
  it("exposes only today and upcoming by default, all read-only", async () => {
    const { client } = await connect(["today", "upcoming"]);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "get_today",
      "get_upcoming"
    ]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.destructiveHint).toBe(false);
    }
  });

  it("never registers a write tool, even with every group enabled", async () => {
    const { client } = await connect([...toolGroups]);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names.sort()).toEqual([
      "get_project",
      "get_recent_activity",
      "get_task",
      "get_today",
      "get_upcoming",
      "list_projects",
      "search_tasks"
    ]);
    expect(names.join(",")).not.toMatch(
      /create|update|delete|complete|capture/
    );
  });

  it("returns today's plan without internal UI links", async () => {
    const { client } = await connect(["today"]);
    const result = await client.callTool({ name: "get_today", arguments: {} });
    const body = JSON.parse(text(result));
    expect(body.today[0]).toMatchObject({ id: "task-1", overdue: false });
    expect(body.today[0]).not.toHaveProperty("href");
  });

  it("searches tasks with validated inputs and a bounded limit", async () => {
    const { client, fetchMock } = await connect(["tasks"]);
    const result = await client.callTool({
      name: "search_tasks",
      arguments: { query: "synthetic", status: "todo" }
    });
    expect(JSON.parse(text(result)).data).toHaveLength(1);
    const url = fetchMock.mock.calls[0][0] as URL;
    expect(url.searchParams.get("q")).toBe("synthetic");
    expect(url.searchParams.get("limit")).toBe("20");

    const tooMany = await client.callTool({
      name: "search_tasks",
      arguments: { limit: 500 }
    });
    expect(tooMany.isError).toBe(true);
    for (const id of ["../../owner", "a..b", "a.b", "x:y", ""]) {
      const badId = await client.callTool({
        name: "get_task",
        arguments: { id }
      });
      expect(badId.isError, id).toBe(true);
      expect(JSON.stringify(badId.content)).not.toContain("INTERNAL_ERROR");
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns task details and reports missing records as tool errors", async () => {
    const { client } = await connect(["tasks"]);
    const found = await client.callTool({
      name: "get_task",
      arguments: { id: "task-1" }
    });
    expect(JSON.parse(text(found)).project.title).toBe("Synthetic project");
    const missing = await client.callTool({
      name: "get_task",
      arguments: { id: "missing" }
    });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toMatch(/^NOT_FOUND/);
  });

  it("lists projects with progress and recent activity", async () => {
    const { client } = await connect(["projects", "activity"]);
    const projects = JSON.parse(
      text(await client.callTool({ name: "list_projects", arguments: {} }))
    );
    expect(projects.data[0].progress.percentComplete).toBe(50);
    const activity = JSON.parse(
      text(
        await client.callTool({ name: "get_recent_activity", arguments: {} })
      )
    );
    expect(activity.data[0]).toMatchObject({ type: "created", entity: "task" });
    expect(activity.data[0]).not.toHaveProperty("id");
    expect(activity.meta).toEqual({
      history: "reconstructed",
      auditLog: false
    });
  });
});
