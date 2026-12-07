import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { prisma } from "@/lib/prisma";
import {
  createTask,
  completeTask,
  completeTaskWithUndo,
  reopenTaskWithUndo,
  updateTask,
  updateTaskWithUndo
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

  it("reports a description-only edit as not restorable, with no undo record", async () => {
    const task = await createTask({ title: "Describe me", status: "todo" });
    const result = await updateTaskWithUndo(task.id, {
      title: "Describe me",
      description: "New notes",
      status: "todo",
      priority: "medium"
    });
    expect(result?.undo).toBeNull();
    expect(result?.notRestored).toEqual(["description"]);
  });

  it("restores only the undoable fields of a mixed edit and reports the rest", async () => {
    const task = await createTask({
      title: "Mixed",
      status: "todo",
      priority: "low"
    });
    const result = await updateTaskWithUndo(task.id, {
      title: "Mixed renamed",
      description: "Changed too",
      status: "todo",
      priority: "high"
    });
    expect(result?.undo?.before).toEqual({ title: "Mixed", priority: "low" });
    expect(result?.undo?.after).toEqual({
      title: "Mixed renamed",
      priority: "high"
    });
    expect(result?.notRestored).toEqual(["description"]);
    expect(await applyTaskUndo(result!.undo!)).toBe("restored");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.title).toBe("Mixed");
    expect(row.description).toBe("Changed too");
  });

  it("reports a tag change as not restorable", async () => {
    const tag = await prisma.tag.create({
      data: { name: `undo-tag-${Date.now()}-${Math.random()}` }
    });
    const task = await createTask({ title: "Tagged", status: "todo" });
    const result = await updateTaskWithUndo(task.id, {
      title: "Tagged",
      status: "todo",
      priority: "medium",
      tagIds: [tag.id]
    });
    expect(result?.notRestored).toEqual(["tags"]);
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

  it("records an edit and restores title, priority and status together", async () => {
    const task = await createTask({ title: "Before", priority: "low" });
    const result = await updateTaskWithUndo(task.id, {
      title: "After",
      priority: "high",
      status: "done"
    });
    expect(result?.undo).toMatchObject({
      operation: "edit",
      before: {
        title: "Before",
        priority: "low",
        status: "todo",
        completedAt: null
      },
      after: { title: "After", priority: "high", status: "done" }
    });
    expect(await applyTaskUndo(result!.undo!)).toBe("restored");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row).toMatchObject({
      title: "Before",
      priority: "low",
      status: "todo",
      completedAt: null
    });
  });

  it("records a date-only change as a planning undo", async () => {
    const task = await createTask({ title: "Plan me", dueDate: "2030-05-10" });
    const result = await updateTaskWithUndo(task.id, {
      startDate: "2030-05-02",
      dueDate: "2030-05-12"
    });
    expect(result?.undo).toMatchObject({
      operation: "plan",
      before: { startDate: null, dueDate: "2030-05-10" },
      after: { startDate: "2030-05-02", dueDate: "2030-05-12" }
    });
    expect(await applyTaskUndo(result!.undo!)).toBe("restored");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.startDate).toBeNull();
    expect(row.dueDate?.toISOString().slice(0, 10)).toBe("2030-05-10");
  });

  it("returns no undo record when only non-undoable fields change", async () => {
    const task = await createTask({ title: "Described" });
    const result = await updateTaskWithUndo(task.id, {
      description: "Added later"
    });
    expect(result?.undo).toBeNull();
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.description).toBe("Added later");
  });

  it("keeps edit validation: a start after the deadline is refused and nothing changes", async () => {
    const task = await createTask({ title: "Dates", dueDate: "2030-05-10" });
    await expect(
      updateTaskWithUndo(task.id, { startDate: "2030-06-01" })
    ).rejects.toThrow();
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.startDate).toBeNull();
  });

  it("reports a conflict when an edit is undone after a newer change", async () => {
    const task = await createTask({ title: "Contested" });
    const result = await updateTaskWithUndo(task.id, { priority: "urgent" });
    await updateTask(task.id, { priority: "low" });
    expect(await applyTaskUndo(result!.undo!)).toBe("conflict");
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.priority).toBe("low");
  });

  it("reopens a done task and undo restores the original completion time", async () => {
    const task = await createTask({ title: "Reopen me" });
    const completed = await completeTask(task.id);
    const original = iso(completed!.completedAt);
    const result = await reopenTaskWithUndo(task.id);
    expect(result?.undo).toMatchObject({
      operation: "reopen",
      before: { status: "done", completedAt: original },
      after: { status: "todo", completedAt: null }
    });
    const reopened = await prisma.task.findUniqueOrThrow({
      where: { id: task.id }
    });
    expect(reopened.status).toBe("todo");
    expect(reopened.completedAt).toBeNull();
    expect(await applyTaskUndo(result!.undo!)).toBe("restored");
    const restored = await prisma.task.findUniqueOrThrow({
      where: { id: task.id }
    });
    expect(restored.status).toBe("done");
    expect(iso(restored.completedAt)).toBe(original);
  });

  it("does not reopen an open task and reports a missing task", async () => {
    const task = await createTask({ title: "Already open" });
    const open = await reopenTaskWithUndo(task.id);
    expect(open?.undo).toBeNull();
    expect(await reopenTaskWithUndo("missing-id-123")).toBeNull();
    expect(
      await updateTaskWithUndo("missing-id-123", { title: "x" })
    ).toBeNull();
  });
});
