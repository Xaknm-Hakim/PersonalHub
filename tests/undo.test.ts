import { describe, expect, it } from "vitest";
import { makeUndoRecord, planUndo, undoableOperations } from "@/lib/undo";

describe("undo planning", () => {
  const complete = makeUndoRecord(
    "complete",
    "task-1",
    { status: "todo" },
    { status: "done" }
  );

  it("restores the prior values when the row still shows the result", () => {
    expect(planUndo(complete, { status: "done" })).toEqual({
      kind: "apply",
      restore: { status: "todo" }
    });
  });

  it("reports a conflict when the row changed after the operation", () => {
    expect(planUndo(complete, { status: "doing" })).toEqual({
      kind: "conflict",
      field: "status"
    });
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

  it("rejects records whose before and after fields differ", () => {
    expect(() =>
      makeUndoRecord("edit", "task-3", { title: "a" }, { status: "done" })
    ).toThrow();
  });

  it("rejects fields that are not undoable, such as deletion-only state", () => {
    expect(() =>
      makeUndoRecord(
        "edit",
        "task-4",
        { projectId: "p" } as never,
        { projectId: "q" } as never
      )
    ).toThrow(/not undoable/);
  });

  it("offers no delete operation, because deletion is not undoable in v5.0", () => {
    expect(undoableOperations).not.toContain("delete");
  });
});
