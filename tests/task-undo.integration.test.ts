import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { prisma } from "@/lib/prisma";
import { createTask, completeTask, updateTask } from "@/features/tasks/service";
import { applyTaskUndo } from "@/features/tasks/undo";
import { makeUndoRecord } from "@/lib/undo";

import {
  assertDisposableDatabase,
  disposableDatabase
} from "./support/disposable-database";
disposableDatabase();

beforeEach(async () => {
  await assertDisposableDatabase((sql) => prisma.$queryRawUnsafe(sql));
  await prisma.task.deleteMany();
});

describe("persisted task undo", () => {
  it("restores status and clears completedAt after completion", async () => {
    const task = await createTask({ title: "Write notes", status: "todo" });
    await completeTask(task.id);
    const record = makeUndoRecord(
      "complete",
      task.id,
      { status: "todo" },
      { status: "done" }
    );

    expect(await applyTaskUndo(record)).toBe("restored");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.status).toBe("todo");
    expect(row.completedAt).toBeNull();
  });

  it("reports a conflict and leaves a newer change untouched", async () => {
    const task = await createTask({ title: "Plan week", status: "todo" });
    await completeTask(task.id);
    const record = makeUndoRecord(
      "complete",
      task.id,
      { status: "todo" },
      { status: "done" }
    );
    await updateTask(task.id, { status: "doing" });

    expect(await applyTaskUndo(record)).toBe("conflict");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.status).toBe("doing");
  });

  it("restores a cleared planned day as a persisted date", async () => {
    const task = await createTask({
      title: "Plan day",
      status: "todo",
      startDate: "2026-12-09"
    });
    const record = makeUndoRecord(
      "plan",
      task.id,
      { startDate: "2026-12-09" },
      { startDate: null }
    );
    await updateTask(task.id, { startDate: null });

    expect(await applyTaskUndo(record)).toBe("restored");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.startDate?.toISOString().slice(0, 10)).toBe("2026-12-09");
  });

  it("reports missing when the task was permanently deleted", async () => {
    const task = await createTask({ title: "Gone", status: "todo" });
    const record = makeUndoRecord(
      "edit",
      task.id,
      { title: "Gone" },
      { title: "Changed" }
    );
    await prisma.task.delete({ where: { id: task.id } });

    expect(await applyTaskUndo(record)).toBe("missing");
  });
});
