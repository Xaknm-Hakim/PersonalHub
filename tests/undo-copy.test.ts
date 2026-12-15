import { describe, expect, it } from "vitest";
import { describeUndo, listLabels } from "@/lib/undo-copy";
import { makeUndoRecord } from "@/lib/undo";

const edit = makeUndoRecord(
  "edit",
  "task-1",
  { title: "Old", priority: "low" },
  { title: "New", priority: "high" }
);

describe("describeUndo", () => {
  it("lists only the fields an undo restores", () => {
    expect(describeUndo(edit).restores).toEqual(["title", "priority"]);
  });

  it("reports changed fields that undo keeps", () => {
    const copy = describeUndo(edit, ["description", "tags"]);
    expect(copy.canUndo).toBe(true);
    expect(copy.keeps).toEqual(["description", "tags"]);
  });

  it("offers no undo when only unrestorable fields changed", () => {
    const copy = describeUndo(null, ["description"]);
    expect(copy.canUndo).toBe(false);
    expect(copy.keeps).toEqual(["description"]);
  });

  it("names deadlines and start dates in plain language", () => {
    const planned = makeUndoRecord(
      "plan",
      "task-2",
      { startDate: "2026-12-07", dueDate: null },
      { startDate: "2026-12-08", dueDate: null }
    );
    expect(describeUndo(planned).restores).toEqual(["start date", "deadline"]);
  });

  it("does not list completion time as a separate field", () => {
    const complete = makeUndoRecord(
      "complete",
      "task-3",
      { status: "todo", completedAt: null },
      { status: "done", completedAt: "2026-12-07T08:00:00.000Z" }
    );
    expect(describeUndo(complete).restores).toEqual(["status"]);
  });
});

describe("listLabels", () => {
  it("joins labels for a sentence", () => {
    expect(listLabels(["title"])).toBe("title");
    expect(listLabels(["title", "status"])).toBe("title and status");
    expect(listLabels(["a", "b", "c"])).toBe("a, b and c");
  });
});
