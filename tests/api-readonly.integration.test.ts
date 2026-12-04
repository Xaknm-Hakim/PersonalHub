import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { taskDetailSelect } from "@/features/tasks/service";
import { prisma } from "@/lib/prisma";
import { GET as listTasks } from "@/app/api/v1/tasks/route";
import { GET as getTask } from "@/app/api/v1/tasks/[id]/route";
import { GET as listProjects } from "@/app/api/v1/projects/route";
import { GET as getProject } from "@/app/api/v1/projects/[id]/route";
import { GET as activity } from "@/app/api/v1/activity/route";
import { addDays, todayDateOnly } from "@/lib/domain/dates";
import { encodeCursor } from "@/lib/pagination";
import { bootstrapOwner } from "@/lib/auth/owner";
import { createApiToken } from "@/lib/auth/api-tokens";
import {
  assertDisposableDatabase,
  disposableDatabase
} from "./support/disposable-database";

disposableDatabase();

let readToken = "";
let writeOnlyToken = "";
const get = (url: string, token = readToken) =>
  new Request(`http://localhost${url}`, {
    headers: { authorization: `Bearer ${token}` }
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function reset() {
  await assertDisposableDatabase((sql) => prisma.$queryRawUnsafe(sql));
  await prisma.loginThrottle.deleteMany();
  await prisma.session.deleteMany();
  await prisma.apiToken.deleteMany();
  await prisma.owner.deleteMany();
  await prisma.note.deleteMany();
  await prisma.task.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.project.deleteMany();
  await prisma.tag.deleteMany();
  await bootstrapOwner("correct horse battery staple");
  readToken = (await createApiToken({ name: "Reader", scopes: ["read"] }))
    .plaintext;
  writeOnlyToken = (await createApiToken({ name: "Writer", scopes: ["write"] }))
    .plaintext;
}

describe("read-only API expansion against PostgreSQL", () => {
  beforeEach(reset);
  afterAll(async () => prisma.$disconnect());

  it("requires the read scope on every new endpoint", async () => {
    const project = await prisma.project.create({
      data: { title: "Synthetic" }
    });
    const calls = [
      () => listProjects(get("/api/v1/projects", writeOnlyToken)),
      () =>
        getProject(
          get(`/api/v1/projects/${project.id}`, writeOnlyToken),
          params(project.id)
        ),
      () => activity(get("/api/v1/activity", writeOnlyToken))
    ];
    for (const call of calls) {
      const response = await call();
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    for (const route of [listProjects, activity]) {
      const response = await route(
        new Request("http://localhost/api/v1/projects")
      );
      expect(response.status).toBe(401);
    }
  });

  it("keeps the legacy task list and adds opt-in pagination", async () => {
    const today = todayDateOnly();
    for (let index = 0; index < 5; index++)
      await prisma.task.create({
        data: { title: `Task ${index}`, dueDate: addDays(today, index) }
      });
    const legacy = await (await listTasks(get("/api/v1/tasks"))).json();
    expect(legacy.page).toBeUndefined();
    expect(legacy.data).toHaveLength(5);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const response = await listTasks(
        get(
          `/api/v1/tasks?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
        )
      );
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.page.limit).toBe(2);
      seen.push(...body.data.map((task: { title: string }) => task.title));
      cursor = body.page.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(["Task 0", "Task 1", "Task 2", "Task 3", "Task 4"]);
  });

  it("validates list parameters with structured 422 errors", async () => {
    for (const query of [
      "limit=0",
      "limit=101",
      "limit=abc",
      "limit=1.5",
      "cursor=12",
      "cursor=o1.zzzz",
      "unknown=1",
      "projectId=%3Cscript%3E",
      `q=${"x".repeat(301)}`
    ]) {
      const response = await listTasks(get(`/api/v1/tasks?${query}`));
      expect(response.status, query).toBe(422);
      const body = await response.json();
      expect(body.error.code).toBe("VALIDATION_ERROR");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(
      (await listProjects(get("/api/v1/projects?status=nope"))).status
    ).toBe(422);
    expect(
      (await activity(get("/api/v1/activity?since=yesterday"))).status
    ).toBe(422);
  });

  it("searches and filters tasks by project, and returns task details", async () => {
    const project = await prisma.project.create({
      data: { title: "Thesis", status: "active" }
    });
    const inProject = await prisma.task.create({
      data: {
        title: "Draft literature review",
        description: "Chapter two",
        projectId: project.id
      }
    });
    await prisma.task.create({ data: { title: "Buy groceries" } });

    const filtered = await (
      await listTasks(get(`/api/v1/tasks?projectId=${project.id}&limit=10`))
    ).json();
    expect(filtered.data.map((task: { id: string }) => task.id)).toEqual([
      inProject.id
    ]);
    const searched = await (
      await listTasks(get("/api/v1/tasks?q=CHAPTER&limit=10"))
    ).json();
    expect(searched.data).toHaveLength(1);

    await prisma.note.create({
      data: {
        title: "Private linked note",
        body: "secret body",
        linkedTaskId: inProject.id
      }
    });
    const detail = await getTask(
      get(`/api/v1/tasks/${inProject.id}`),
      params(inProject.id)
    );
    const body = await detail.json();
    // The detail query selects only returned columns and never loads notes.
    expect(Object.keys(taskDetailSelect)).not.toContain("notes");
    expect(taskDetailSelect.project.select).toEqual({
      id: true,
      title: true,
      status: true
    });
    expect(JSON.stringify(body)).not.toMatch(/Private linked note|secret/);
    // Backward-compatible shape: the same keys as before the projection change.
    expect(Object.keys(body.data).sort()).toEqual(
      [
        "completedAt",
        "createdAt",
        "description",
        "dueDate",
        "id",
        "priority",
        "project",
        "projectId",
        "startDate",
        "status",
        "tags",
        "title",
        "updatedAt"
      ].sort()
    );
    expect(body.data).toMatchObject({
      id: inProject.id,
      project: { id: project.id, title: "Thesis", status: "active" }
    });
    expect(body.data.createdAt).toMatch(/Z$/);
    expect(body.data).not.toHaveProperty("notes");
    expect(Object.keys(taskDetailSelect).sort()).toEqual(
      Object.keys(body.data).sort()
    );

    const missing = await getTask(
      get("/api/v1/tasks/missing-id"),
      params("missing-id")
    );
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");
  });

  it("lists projects with progress and never exposes private fields", async () => {
    const today = todayDateOnly();
    const project = await prisma.project.create({
      data: {
        title: "Home lab",
        status: "active",
        type: "infrastructure",
        localPath: "/Users/someone/private/homelab",
        lessonsLearned: "Private reflection",
        nextAction: "Rack the switch"
      }
    });
    await prisma.project.create({ data: { title: "Empty", status: "paused" } });
    await prisma.task.createMany({
      data: [
        { title: "a", status: "done", projectId: project.id },
        { title: "b", status: "done", projectId: project.id },
        { title: "c", status: "todo", projectId: project.id },
        {
          title: "d",
          status: "doing",
          projectId: project.id,
          dueDate: addDays(today, -2)
        },
        { title: "e", status: "cancelled", projectId: project.id }
      ]
    });

    const list = await listProjects(get("/api/v1/projects?limit=1"));
    const listBody = await list.json();
    expect(listBody.data).toHaveLength(1);
    expect(listBody.page.nextCursor).toEqual(expect.any(String));
    const all = await (
      await listProjects(get("/api/v1/projects?status=active"))
    ).json();
    expect(all.data).toHaveLength(1);
    expect(all.data[0].progress).toEqual({
      totalTasks: 5,
      openTasks: 2,
      doneTasks: 2,
      cancelledTasks: 1,
      overdueTasks: 1,
      percentComplete: 50
    });
    expect(all.data[0]).not.toHaveProperty("nextAction");

    const detail = await (
      await getProject(
        get(`/api/v1/projects/${project.id}`),
        params(project.id)
      )
    ).json();
    expect(detail.data).toMatchObject({
      id: project.id,
      nextAction: "Rack the switch",
      closed: false
    });
    const serialized = JSON.stringify([listBody, all, detail]);
    expect(serialized).not.toMatch(/localPath|lessonsLearned|homelab|Private/);

    const empty = await (
      await listProjects(get("/api/v1/projects?status=paused"))
    ).json();
    expect(empty.data[0].progress.percentComplete).toBeNull();
    expect(
      (
        await getProject(
          get("/api/v1/projects/does-not-exist"),
          params("does-not-exist")
        )
      ).status
    ).toBe(404);
  });

  it("derives a newest-first activity feed with filters and pagination", async () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 10, 1, 9, minutes));
    await prisma.task.create({
      data: { title: "Old task", createdAt: at(0) }
    });
    await prisma.task.create({
      data: {
        title: "Finished task",
        createdAt: at(1),
        status: "done",
        completedAt: at(5)
      }
    });
    await prisma.project.create({
      data: { title: "New project", createdAt: at(3) }
    });
    await prisma.assignment.create({
      data: {
        title: "Essay",
        courseCode: "SYN101",
        courseName: "Synthetic",
        deadline: new Date(Date.UTC(2026, 10, 30)),
        createdAt: at(2)
      }
    });
    await prisma.note.create({
      data: { title: "Private note", body: "secret", createdAt: at(4) }
    });

    const body = await (await activity(get("/api/v1/activity"))).json();
    expect(
      body.data.map(
        (event: { entity: string; type: string; title: string }) =>
          `${event.entity}.${event.type}:${event.title}`
      )
    ).toEqual([
      "task.completed:Finished task",
      "project.created:New project",
      "assignment.created:Essay",
      "task.created:Finished task",
      "task.created:Old task"
    ]);
    expect(JSON.stringify(body)).not.toMatch(/Private note|secret/);
    expect(body.page).toEqual({ limit: 20, nextCursor: null });
    expect(body.meta).toEqual({
      history: "reconstructed",
      auditLog: false,
      derivedFrom: ["createdAt", "completedAt"],
      eventTypes: ["created", "completed"]
    });

    const tasksOnly = await (
      await activity(get("/api/v1/activity?entity=task"))
    ).json();
    expect(tasksOnly.data).toHaveLength(3);
    const recent = await (
      await activity(
        get(`/api/v1/activity?since=${encodeURIComponent(at(3).toISOString())}`)
      )
    ).json();
    expect(recent.data).toHaveLength(2);

    const first = await (
      await activity(get("/api/v1/activity?limit=2"))
    ).json();
    const second = await (
      await activity(
        get(
          `/api/v1/activity?limit=2&cursor=${encodeURIComponent(first.page.nextCursor)}`
        )
      )
    ).json();
    expect(second.data.map((event: { id: string }) => event.id)).toEqual(
      body.data.slice(2, 4).map((event: { id: string }) => event.id)
    );
  });

  it("applies one pagination contract: depth caps, short final page, 422 beyond depth", async () => {
    const base = Date.UTC(2026, 0, 1);
    await prisma.task.createMany({
      data: Array.from({ length: 1_005 }, (_, index) => ({
        title: `Bulk ${index}`,
        createdAt: new Date(base + index * 1000)
      }))
    });
    let cursor: string | null = null;
    let seen = 0;
    let pages = 0;
    do {
      const response = await activity(
        get(
          `/api/v1/activity?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
        )
      );
      expect(response.status).toBe(200);
      const body = await response.json();
      seen += body.data.length;
      cursor = body.page.nextCursor;
      pages++;
    } while (cursor && pages < 20);
    // 1,005 events exist; exactly the documented 1,000 are reachable.
    expect(seen).toBe(1_000);
    expect(pages).toBe(10);

    const shortened = await (
      await activity(
        get(`/api/v1/activity?limit=30&cursor=${encodeCursor(990)}`)
      )
    ).json();
    expect(shortened.data).toHaveLength(10);
    expect(shortened.page.nextCursor).toBeNull();

    for (const offset of [1_000, 5_000]) {
      const beyond = await activity(
        get(`/api/v1/activity?cursor=${encodeCursor(offset)}`)
      );
      expect(beyond.status).toBe(422);
      expect((await beyond.json()).error.fields).toEqual({
        cursor: "Cursor is invalid."
      });
    }
    expect(
      (await listTasks(get(`/api/v1/tasks?cursor=${encodeCursor(10_000)}`)))
        .status
    ).toBe(422);
    expect(
      (
        await listProjects(
          get(`/api/v1/projects?cursor=${encodeCursor(10_000)}`)
        )
      ).status
    ).toBe(422);
    expect(
      (await listTasks(get(`/api/v1/tasks?cursor=${encodeCursor(1_000)}`)))
        .status
    ).toBe(200);
  });
});
