import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { createTask } from "@/features/tasks/service";
import { buildCaptureInput, captureLanding } from "@/features/tasks/capture";
import { inboxTaskRows } from "@/features/planning/inbox-query";
import { searchWorkspace } from "@/features/search/service";
import { ValidationError, dateOnly } from "@/lib/domain/dates";
import { PER_TYPE_LIMIT, TOTAL_LIMIT } from "@/lib/search";
import {
  assertDisposableDatabase,
  disposableDatabase
} from "./support/disposable-database";
disposableDatabase();

const marker = "zqcap";

async function clean() {
  await prisma.note.deleteMany({ where: { title: { contains: marker } } });
  await prisma.task.deleteMany({ where: { title: { contains: marker } } });
  await prisma.assignment.deleteMany({
    where: { title: { contains: marker } }
  });
  await prisma.project.deleteMany({ where: { title: { contains: marker } } });
}

beforeEach(async () => {
  await assertDisposableDatabase((sql) => prisma.$queryRawUnsafe(sql));
  await clean();
});
afterAll(clean);

const taskCount = () =>
  prisma.task.count({ where: { title: { contains: marker } } });

describe("global capture", () => {
  it("puts an undated capture in the Inbox", async () => {
    const task = await createTask(
      buildCaptureInput({ title: `${marker} undated` })
    );
    expect(task.startDate).toBeNull();
    expect(task.dueDate).toBeNull();
    expect(task.status).toBe("todo");
    expect(
      captureLanding({
        startDate: dateOnly(task.startDate),
        dueDate: dateOnly(task.dueDate)
      })
    ).toBe("inbox");
    const inbox = await inboxTaskRows();
    expect(JSON.stringify(inbox)).toContain(task.id);
  });

  it("keeps a planned date, a deadline, a priority and a project, and skips the Inbox", async () => {
    const project = await prisma.project.create({
      data: { title: `${marker} project` }
    });
    const task = await createTask(
      buildCaptureInput({
        title: `${marker} dated`,
        startDate: "2026-12-09",
        dueDate: "2026-12-12",
        priority: "high",
        projectId: project.id
      })
    );
    expect(dateOnly(task.startDate)).toBe("2026-12-09");
    expect(dateOnly(task.dueDate)).toBe("2026-12-12");
    expect(task.priority).toBe("high");
    expect(task.projectId).toBe(project.id);
    const inbox = await inboxTaskRows();
    expect(JSON.stringify(inbox)).not.toContain(task.id);
  });

  it("refuses a deadline before the planned date and writes nothing", async () => {
    const before = await taskCount();
    await expect(
      createTask(
        buildCaptureInput({
          title: `${marker} backwards`,
          startDate: "2026-12-12",
          dueDate: "2026-12-09"
        })
      )
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await taskCount()).toBe(before);
  });

  it("refuses a missing title, an unknown project and a bad priority without writing", async () => {
    const before = await taskCount();
    await expect(
      createTask(buildCaptureInput({ title: "   " }))
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createTask(
        buildCaptureInput({ title: `${marker} p`, projectId: "missing-id" })
      )
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createTask(
        buildCaptureInput({ title: `${marker} q`, priority: "whenever" })
      )
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await taskCount()).toBe(before);
  });
});

describe("workspace search", () => {
  it("returns nothing for text that matches nothing", async () => {
    expect(await searchWorkspace(`${marker}-nomatch-xyz`)).toEqual([]);
  });

  it("finds each entity type with its context", async () => {
    const project = await prisma.project.create({
      data: { title: `${marker} Atlas`, status: "active", type: "software" }
    });
    await prisma.task.create({
      data: {
        title: `${marker} Atlas task`,
        projectId: project.id,
        dueDate: new Date("2026-12-12T00:00:00Z")
      }
    });
    await prisma.assignment.create({
      data: {
        title: `${marker} Atlas essay`,
        courseCode: "CS101",
        courseName: "Computing",
        deadline: new Date("2026-12-15T00:00:00Z")
      }
    });
    await prisma.note.create({
      data: {
        title: `${marker} Atlas note`,
        body: "Meeting notes",
        projectId: project.id
      }
    });
    const found = await searchWorkspace("atlas");
    const mine = found.filter((hit) => hit.title.includes(marker));
    expect(mine.map((hit) => hit.type)).toEqual([
      "task",
      "assignment",
      "project",
      "note"
    ]);
    const task = mine.find((hit) => hit.type === "task")!;
    expect(task.context).toContain(`${marker} Atlas`);
    expect(task.context).toContain("Deadline 12 Dec");
    expect(task.href).toBe(`/tasks?edit=${task.id}`);
    expect(task.actions).toEqual(["complete", "plan-today"]);
    const assignment = mine.find((hit) => hit.type === "assignment")!;
    expect(assignment.context).toContain("CS101");
    expect(assignment.actions).toEqual([]);
    expect(mine.find((hit) => hit.type === "note")!.context).toContain(
      `${marker} Atlas`
    );
  });

  it("is case-insensitive and does not offer actions for a closed task", async () => {
    await prisma.task.create({
      data: { title: `${marker} Finished item`, status: "done" }
    });
    const found = await searchWorkspace(`${marker.toUpperCase()} FINISHED`);
    expect(found).toHaveLength(1);
    expect(found[0].actions).toEqual([]);
  });

  it("bounds rows per type and in total", async () => {
    await prisma.task.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        title: `${marker} bulk task ${i}`
      }))
    });
    await prisma.assignment.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        title: `${marker} bulk assignment ${i}`,
        courseCode: "X1",
        courseName: "X",
        deadline: new Date("2026-12-20T00:00:00Z")
      }))
    });
    await prisma.project.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        title: `${marker} bulk project ${i}`
      }))
    });
    await prisma.note.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        title: `${marker} bulk note ${i}`,
        body: "body"
      }))
    });
    const hits = await searchWorkspace(`${marker} bulk`);
    expect(hits.length).toBeLessThanOrEqual(TOTAL_LIMIT);
    for (const type of ["task", "assignment", "project", "note"])
      expect(
        hits.filter((hit) => hit.type === type).length
      ).toBeLessThanOrEqual(PER_TYPE_LIMIT);
    expect(hits).toHaveLength(TOTAL_LIMIT);
  });
});
