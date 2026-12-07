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
      },
      {
        id: "planned-early-due",
        title: "Planned, deadline earlier",
        status: "todo",
        startDate: new Date(`${day}T00:00:00Z`),
        dueDate: new Date("2026-12-01T00:00:00Z")
      },
      {
        id: "planned-later-due",
        title: "Planned, deadline later",
        status: "todo",
        startDate: new Date(`${day}T00:00:00Z`),
        dueDate: new Date("2026-12-20T00:00:00Z")
      }
    ]
  });
});

describe("Inbox and Today queries", () => {
  it("returns only open tasks with no dates for Inbox", async () => {
    const ids = (await inboxTaskRows()).map((row) => row.id);
    expect(ids).toEqual(["inbox"]);
  });

  it("returns each open task that is due or starts today once, with its placement", async () => {
    const rows = await todayTaskRows(day);
    const placements = Object.fromEntries(
      rows.map((row) => [row.id, row.placement])
    );
    expect(placements).toEqual({
      both: "due",
      "due-only": "due",
      "start-only": "planned",
      "planned-early-due": "planned",
      "planned-later-due": "planned"
    });
    expect(rows).toHaveLength(5);
  });

  it("keeps the deadline of a planned task unchanged", async () => {
    const row = await prisma.task.findUniqueOrThrow({
      where: { id: "planned-later-due" }
    });
    expect(row.dueDate?.toISOString().slice(0, 10)).toBe("2026-12-20");
  });
});
