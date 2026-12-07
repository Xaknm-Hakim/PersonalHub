import { describe, expect, it } from "vitest";
import { isInboxTask, todayPlacement } from "@/features/planning/inbox";

const base = { status: "todo", startDate: null, dueDate: null };
const today = "2026-12-07";

describe("Inbox semantics", () => {
  it("includes open tasks with no start or due date", () => {
    expect(isInboxTask(base)).toBe(true);
  });

  it("excludes tasks with a start or a due date", () => {
    expect(isInboxTask({ ...base, startDate: today })).toBe(false);
    expect(isInboxTask({ ...base, dueDate: today })).toBe(false);
  });

  it("excludes completed and cancelled tasks", () => {
    expect(isInboxTask({ ...base, status: "done" })).toBe(false);
    expect(isInboxTask({ ...base, status: "cancelled" })).toBe(false);
  });
});

describe("Today placement", () => {
  it("places a due-today task as due", () => {
    expect(todayPlacement({ ...base, dueDate: today }, today)).toBe("due");
  });

  it("places a start-only task as planned for its start day", () => {
    expect(todayPlacement({ ...base, startDate: today }, today)).toBe(
      "planned"
    );
  });

  it("places a start-today task with a later deadline as planned", () => {
    expect(
      todayPlacement(
        { ...base, startDate: today, dueDate: "2026-12-12" },
        today
      )
    ).toBe("planned");
  });

  it("places a start-today task with an earlier deadline as planned", () => {
    expect(
      todayPlacement(
        { ...base, startDate: today, dueDate: "2026-12-01" },
        today
      )
    ).toBe("planned");
  });

  it("shows a start-and-due task on the same day once, as due", () => {
    expect(
      todayPlacement({ ...base, startDate: today, dueDate: today }, today)
    ).toBe("due");
  });

  it("does not treat a start date on another day as today", () => {
    expect(
      todayPlacement({ ...base, startDate: "2026-12-08" }, today)
    ).toBeNull();
  });

  it("never places a closed task", () => {
    expect(
      todayPlacement({ ...base, status: "done", dueDate: today }, today)
    ).toBeNull();
    expect(
      todayPlacement({ ...base, status: "cancelled", startDate: today }, today)
    ).toBeNull();
  });

  it("never changes the deadline when a task is planned for today", () => {
    const task = { ...base, startDate: today, dueDate: "2026-12-12" };
    expect(todayPlacement(task, today)).toBe("planned");
    expect(task.dueDate).toBe("2026-12-12");
  });
});
