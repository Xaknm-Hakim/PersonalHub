import { describe, expect, it } from "vitest";
import {
  analyseItem,
  bucketStatus,
  daysBetween,
  isHiddenByAge,
  priorityForImportance,
  quadrantFor,
  type BrainerItem
} from "@/lib/brainer";

const TODAY = "2026-12-15";

function item(overrides: Partial<BrainerItem>): BrainerItem {
  return {
    id: "x",
    kind: "task",
    title: "Item",
    rawStatus: "todo",
    status: "todo",
    priority: "medium",
    dueDate: null,
    completedDate: null,
    tags: [],
    ...overrides
  };
}

describe("urgency", () => {
  it("is urgent when overdue, due today, tomorrow or the day after", () => {
    expect(analyseItem(item({ dueDate: "2026-12-10" }), TODAY).urgent).toBe(
      true
    );
    expect(analyseItem(item({ dueDate: TODAY }), TODAY).urgent).toBe(true);
    expect(analyseItem(item({ dueDate: "2026-12-16" }), TODAY).urgent).toBe(
      true
    );
    expect(analyseItem(item({ dueDate: "2026-12-17" }), TODAY).urgent).toBe(
      true
    );
  });

  it("is not urgent three or more days out, and never without a due date", () => {
    expect(analyseItem(item({ dueDate: "2026-12-18" }), TODAY).urgent).toBe(
      false
    );
    expect(analyseItem(item({ dueDate: null }), TODAY).urgent).toBe(false);
  });

  it("gives Doing status no bump", () => {
    const doing = item({
      rawStatus: "doing",
      status: "doing",
      dueDate: "2026-12-30"
    });
    expect(analyseItem(doing, TODAY).urgent).toBe(false);
    expect(analyseItem(doing, TODAY).score).toBe(2);
  });

  it("counts calendar days in UTC, regardless of time of day", () => {
    expect(daysBetween("2026-12-15", "2026-12-17")).toBe(2);
    expect(daysBetween("2026-12-31", "2027-01-02")).toBe(2);
  });
});

describe("importance", () => {
  it("scores priority points: high 3, medium 2, low 1", () => {
    expect(analyseItem(item({ priority: "high" }), TODAY).score).toBe(3);
    expect(analyseItem(item({ priority: "medium" }), TODAY).score).toBe(2);
    expect(analyseItem(item({ priority: "low" }), TODAY).score).toBe(1);
  });

  it("adds 1 for an assignment, and for a task tagged PPD", () => {
    expect(
      analyseItem(item({ kind: "assignment", priority: "medium" }), TODAY).score
    ).toBe(3);
    expect(
      analyseItem(item({ priority: "medium", tags: ["ppd"] }), TODAY).score
    ).toBe(3);
    expect(
      analyseItem(item({ priority: "medium", tags: ["travel"] }), TODAY).score
    ).toBe(2);
  });

  it("treats a score of 3 or more as important", () => {
    expect(analyseItem(item({ priority: "high" }), TODAY).important).toBe(true);
    expect(analyseItem(item({ priority: "medium" }), TODAY).important).toBe(
      false
    );
  });

  it("maps urgent priority to the same importance as high", () => {
    expect(analyseItem(item({ priority: "urgent" }), TODAY).important).toBe(
      true
    );
  });
});

describe("quadrants", () => {
  it("places each combination in its quadrant", () => {
    expect(quadrantFor(true, true)).toBe("do");
    expect(quadrantFor(true, false)).toBe("delegate");
    expect(quadrantFor(false, true)).toBe("schedule");
    expect(quadrantFor(false, false)).toBe("delete");
  });
});

describe("drag to priority", () => {
  it("moves to Important as the lowest priority that reaches 3", () => {
    expect(priorityForImportance(true, false)).toBe("high");
    expect(priorityForImportance(true, true)).toBe("medium");
  });

  it("moves to Not important as Low, whatever the bonus", () => {
    expect(priorityForImportance(false, false)).toBe("low");
    expect(priorityForImportance(false, true)).toBe("low");
  });

  it("lands in the dropped importance after the write", () => {
    const assignment = item({ kind: "assignment", priority: "low" });
    const priority = priorityForImportance(true, true);
    const after = analyseItem({ ...assignment, priority }, TODAY);
    expect(after.important).toBe(true);
    const notImportant = analyseItem(
      { ...assignment, priority: priorityForImportance(false, true) },
      TODAY
    );
    expect(notImportant.important).toBe(false);
  });
});

describe("status buckets", () => {
  it("maps task and assignment statuses to Todo, Doing and Done", () => {
    expect(bucketStatus("task", "todo")).toBe("todo");
    expect(bucketStatus("task", "doing")).toBe("doing");
    expect(bucketStatus("task", "cancelled")).toBe("done");
    expect(bucketStatus("assignment", "not_started")).toBe("todo");
    expect(bucketStatus("assignment", "in_progress")).toBe("doing");
    expect(bucketStatus("assignment", "submitted")).toBe("done");
  });
});

describe("14-day hiding", () => {
  const done = (completedDate: string | null) =>
    item({ status: "done", rawStatus: "done", completedDate });

  it("hides items completed more than 14 days ago", () => {
    expect(isHiddenByAge(done("2026-11-20"), TODAY)).toBe(true);
  });

  it("keeps items completed within 14 days, and items without a date", () => {
    expect(isHiddenByAge(done("2026-12-01"), TODAY)).toBe(false);
    expect(isHiddenByAge(done(null), TODAY)).toBe(false);
    expect(isHiddenByAge(item({ completedDate: "2026-11-01" }), TODAY)).toBe(
      false
    );
  });
});
