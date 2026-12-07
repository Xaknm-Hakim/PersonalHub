import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { prisma } from "@/lib/prisma";
import {
  createTask,
  completeTask,
  completeTaskWithUndo,
  updateTask
} from "@/features/tasks/service";
import { applyTaskUndo } from "@/features/tasks/undo";
import { makeUndoRecord } from "@/lib/undo";

import {
  assertDisposableDatabase,
  disposableDatabase
} from "./support/disposable-database";
disposableDatabase();

const iso = (value: Date | null) => (value ? value.toISOString() : null);

beforeEach(async () => {
  await assertDisposableDatabase((sql) => prisma.$queryRawUnsafe(sql));
  await prisma.task.deleteMany();
});

describe("persisted task undo", () => {
  it("derives the completion undo record from the persisted row", async () => {
    const task = await createTask({ title: "Derived undo", status: "doing" });
    const result = await completeTaskWithUndo(task.id);
    expect(result?.undo).toMatchObject({
      operation: "complete",
      entityId: task.id,
      before: { status: "doing", completedAt: null },
      after: { status: "done" }
    });

    expect(await applyTaskUndo(result!.undo!)).toBe("restored");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.status).toBe("doing");
    expect(row.completedAt).toBeNull();
  });

  it("returns no undo record when the task is already done", async () => {
    const task = await createTask({ title: "Already closed", status: "done" });
    const result = await completeTaskWithUndo(task.id);
    expect(result?.undo).toBeNull();
  });

  it("restores status and clears completedAt after completion", async () => {
    const task = await createTask({ title: "Write notes", status: "todo" });
    const completed = await completeTask(task.id);
    const record = makeUndoRecord(
      "complete",
      task.id,
      { status: "todo", completedAt: null },
      { status: "done", completedAt: iso(completed!.completedAt) }
    );

    expect(await applyTaskUndo(record)).toBe("restored");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.status).toBe("todo");
    expect(row.completedAt).toBeNull();
  });

  it("restores the original completion timestamp when undoing a reopen", async () => {
    const task = await createTask({ title: "Ship it", status: "todo" });
    const completed = await completeTask(task.id);
    const original = iso(completed!.completedAt);
    await updateTask(task.id, { status: "todo" });
    const record = makeUndoRecord(
      "reopen",
      task.id,
      { status: "done", completedAt: original },
      { status: "todo", completedAt: null }
    );

    expect(await applyTaskUndo(record)).toBe("restored");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.status).toBe("done");
    expect(iso(row.completedAt)).toBe(original);
  });

  it("leaves completedAt alone for a field-only undo", async () => {
    const task = await createTask({ title: "Draft", status: "todo" });
    const completed = await completeTask(task.id);
    const original = iso(completed!.completedAt);
    await updateTask(task.id, { title: "Draft v2" });
    const record = makeUndoRecord(
      "edit",
      task.id,
      { title: "Draft" },
      { title: "Draft v2" }
    );

    expect(await applyTaskUndo(record)).toBe("restored");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.title).toBe("Draft");
    expect(iso(row.completedAt)).toBe(original);
  });

  it("reports a conflict and leaves a newer change untouched", async () => {
    const task = await createTask({ title: "Plan week", status: "todo" });
    const completed = await completeTask(task.id);
    const record = makeUndoRecord(
      "complete",
      task.id,
      { status: "todo", completedAt: null },
      { status: "done", completedAt: iso(completed!.completedAt) }
    );
    await updateTask(task.id, { status: "doing" });

    expect(await applyTaskUndo(record)).toBe("conflict");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.status).toBe("doing");
  });

  it("refuses a restore that would put startDate after a concurrently changed dueDate", async () => {
    const task = await createTask({
      title: "Dated",
      status: "todo",
      startDate: "2026-12-05",
      dueDate: "2026-12-10"
    });
    await updateTask(task.id, { startDate: null });
    const record = makeUndoRecord(
      "plan",
      task.id,
      { startDate: "2026-12-05" },
      { startDate: null }
    );
    await updateTask(task.id, { dueDate: "2026-12-01" });

    expect(await applyTaskUndo(record)).toBe("invalid");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.startDate).toBeNull();
    expect(row.dueDate?.toISOString().slice(0, 10)).toBe("2026-12-01");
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
