import { describe, expect, it } from "vitest";
import {
  makeUndoRecord,
  parseUndoRecord,
  planUndo,
  undoableOperations
} from "@/lib/undo";

const done = "2026-12-07T04:00:00.000Z";

describe("undo planning", () => {
  const complete = makeUndoRecord(
    "complete",
    "task-1",
    { status: "todo", completedAt: null },
    { status: "done", completedAt: done }
  );

  it("restores prior values while the row still shows the result", () => {
    expect(planUndo(complete, { status: "done", completedAt: done })).toEqual({
      kind: "apply",
      restore: { status: "todo", completedAt: null }
    });
  });

  it("reports a conflict when the status changed afterwards", () => {
    expect(planUndo(complete, { status: "doing", completedAt: done })).toEqual({
      kind: "conflict",
      field: "status"
    });
  });

  it("reports a conflict when only completedAt changed", () => {
    expect(
      planUndo(complete, {
        status: "done",
        completedAt: "2026-12-06T01:00:00.000Z"
      })
    ).toEqual({ kind: "conflict", field: "completedAt" });
  });

  it("treats unset dates as equal to null", () => {
    const plan = makeUndoRecord(
      "plan",
      "task-2",
      { startDate: null },
      { startDate: "2026-12-08" }
    );
    expect(planUndo(plan, { startDate: "2026-12-08" }).kind).toBe("apply");
    expect(planUndo(plan, { startDate: null }).kind).toBe("conflict");
  });

  it("offers no delete operation, because deletion is not undoable in v5.0", () => {
    expect(undoableOperations).not.toContain("delete");
  });
});

describe("undo record validation", () => {
  it("rejects fields outside the allowlist", () => {
    expect(() =>
      makeUndoRecord(
        "edit",
        "task-4",
        { projectId: "p" } as never,
        { projectId: "q" } as never
      )
    ).toThrow();
  });

  it("rejects records whose before and after fields differ", () => {
    expect(() =>
      makeUndoRecord("edit", "task-3", { title: "a" }, { priority: "high" })
    ).toThrow();
  });

  it("rejects an unknown status or priority", () => {
    expect(() =>
      makeUndoRecord(
        "edit",
        "task-5",
        { status: "archived", completedAt: null },
        { status: "todo", completedAt: null }
      )
    ).toThrow();
    expect(() =>
      makeUndoRecord(
        "edit",
        "task-5",
        { priority: "critical" },
        { priority: "low" }
      )
    ).toThrow();
  });

  it("rejects impossible calendar dates", () => {
    expect(() =>
      makeUndoRecord(
        "plan",
        "task-6",
        { startDate: "2026-02-30" },
        { startDate: null }
      )
    ).toThrow();
  });

  it("rejects an empty title", () => {
    expect(() =>
      makeUndoRecord("edit", "task-7", { title: "   " }, { title: "x" })
    ).toThrow();
  });

  it("requires completedAt on both sides of a status change", () => {
    expect(() =>
      makeUndoRecord(
        "complete",
        "task-8",
        { status: "todo" },
        { status: "done" }
      )
    ).toThrow();
  });

  it("rejects a non-instant completedAt", () => {
    expect(() =>
      makeUndoRecord(
        "complete",
        "task-9",
        { status: "todo", completedAt: "yesterday" },
        { status: "done", completedAt: done }
      )
    ).toThrow();
  });

  it("rejects completedAt on its own", () => {
    expect(() =>
      parseUndoRecord({
        operation: "edit",
        entityId: "task-11",
        before: { completedAt: null },
        after: { completedAt: done }
      })
    ).toThrow();
  });

  it("rejects a done status without a completion time", () => {
    expect(() =>
      parseUndoRecord({
        operation: "complete",
        entityId: "task-12",
        before: { status: "todo", completedAt: null },
        after: { status: "done", completedAt: null }
      })
    ).toThrow();
  });

  it("rejects a non-done status that keeps a completion time", () => {
    expect(() =>
      parseUndoRecord({
        operation: "reopen",
        entityId: "task-13",
        before: { status: "done", completedAt: done },
        after: { status: "doing", completedAt: done }
      })
    ).toThrow();
  });

  it("accepts a well-formed record from untyped input", () => {
    expect(
      parseUndoRecord({
        operation: "reopen",
        entityId: "task-10",
        before: { status: "done", completedAt: done },
        after: { status: "todo", completedAt: null }
      }).operation
    ).toBe("reopen");
  });
});
