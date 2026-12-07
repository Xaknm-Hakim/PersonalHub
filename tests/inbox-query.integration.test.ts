import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { inboxTaskRows, todayTaskRows } from "@/features/planning/inbox-query";
import {
  assertDisposableDatabase,
  disposableDatabase
} from "./support/disposable-database";
disposableDatabase();

const day = "2026-12-07";

beforeEach(async () => {
  await assertDisposableDatabase((sql) => prisma.$queryRawUnsafe(sql));
  await prisma.task.deleteMany();
  await prisma.task.createMany({
    data: [
      { id: "inbox", title: "Undated", status: "todo" },
      {
        id: "start-only",
        title: "Planned",
        status: "todo",
        startDate: new Date(`${day}T00:00:00Z`)
      },
      {
        id: "both",
        title: "Same day",
        status: "todo",
        startDate: new Date(`${day}T00:00:00Z`),
        dueDate: new Date(`${day}T00:00:00Z`)
      },
      {
        id: "due-only",
        title: "Due today",
        status: "doing",
        dueDate: new Date(`${day}T00:00:00Z`)
      },
      {
        id: "closed",
        title: "Done",
        status: "done",
        dueDate: new Date(`${day}T00:00:00Z`)
      },
      {
        id: "later",
        title: "Later",
        status: "todo",
        startDate: new Date("2026-12-08T00:00:00Z")
      }
    ]
  });
});

describe("Inbox and Today queries", () => {
  it("returns only open tasks with no dates for Inbox", async () => {
    const ids = (await inboxTaskRows()).map((row) => row.id);
    expect(ids).toEqual(["inbox"]);
  });

  it("returns due and planned tasks for Today, each once, without closed tasks", async () => {
    const rows = await todayTaskRows(day);
    expect(rows.map((row) => row.id).sort()).toEqual([
      "both",
      "due-only",
      "start-only"
    ]);
  });
});
