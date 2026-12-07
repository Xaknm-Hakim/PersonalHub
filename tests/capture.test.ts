import { describe, expect, it } from "vitest";
import {
  buildCaptureInput,
  captureLanding,
  captureLandingMessage
} from "@/features/tasks/capture";
import { isInboxTask } from "@/features/planning/inbox";
import { validateTaskInput } from "@/features/tasks/service";
import {
  captureDefaultsFor,
  draftFromDefaults,
  draftIsDirty,
  emptyDraft,
  validateDraft
} from "@/lib/capture-context";
import { ValidationError } from "@/lib/domain/dates";

const params = (query: string) => new URLSearchParams(query);

describe("capture input", () => {
  it("sends no dates when none were entered, so the task is undated", () => {
    const input = buildCaptureInput({ title: "Buy tape" });
    expect(input).toEqual({
      title: "Buy tape",
      status: "todo",
      priority: "medium",
      startDate: null,
      dueDate: null,
      projectId: null
    });
    const task = validateTaskInput(input);
    expect(task.startDate).toBeNull();
    expect(task.dueDate).toBeNull();
    expect(
      isInboxTask({
        status: "todo",
        startDate: null,
        dueDate: null
      })
    ).toBe(true);
  });

  it("treats blank strings from the form as not set", () => {
    const input = buildCaptureInput({
      title: "Plan",
      startDate: "  ",
      dueDate: "",
      priority: "",
      projectId: ""
    });
    expect(input.startDate).toBeNull();
    expect(input.dueDate).toBeNull();
    expect(input.priority).toBe("medium");
    expect(input.projectId).toBeNull();
  });

  it("requires a title under the createTask rules", () => {
    expect(() =>
      validateTaskInput(buildCaptureInput({ title: "   " }))
    ).toThrow(ValidationError);
    expect(() =>
      validateTaskInput(buildCaptureInput({ title: "x".repeat(301) }))
    ).toThrow(ValidationError);
  });

  it("refuses a deadline before the planned date", () => {
    try {
      validateTaskInput(
        buildCaptureInput({
          title: "Order",
          startDate: "2026-12-10",
          dueDate: "2026-12-09"
        })
      );
      throw new Error("expected a validation error");
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).fields.dueDate).toMatch(/before/);
    }
  });

  it("accepts a planned date, a deadline, a priority and a project", () => {
    const task = validateTaskInput(
      buildCaptureInput({
        title: "Order",
        startDate: "2026-12-09",
        dueDate: "2026-12-10",
        priority: "high",
        projectId: "proj_1"
      })
    );
    expect(task.priority).toBe("high");
    expect(task.projectId).toBe("proj_1");
    expect(task.startDate?.toISOString().slice(0, 10)).toBe("2026-12-09");
  });

  it("refuses an unknown priority and an impossible date", () => {
    expect(() =>
      validateTaskInput(buildCaptureInput({ title: "x", priority: "now" }))
    ).toThrow(ValidationError);
    expect(() =>
      validateTaskInput(
        buildCaptureInput({ title: "x", dueDate: "2026-02-31" })
      )
    ).toThrow(ValidationError);
  });

  it("names where a captured task lands", () => {
    expect(captureLanding({ startDate: null, dueDate: null })).toBe("inbox");
    expect(captureLanding({ startDate: "2026-12-09", dueDate: null })).toBe(
      "planned"
    );
    expect(captureLanding({ startDate: null, dueDate: "2026-12-09" })).toBe(
      "deadline"
    );
    expect(
      captureLanding({ startDate: "2026-12-09", dueDate: "2026-12-10" })
    ).toBe("both");
    expect(captureLandingMessage.inbox).toBe("Added to Inbox.");
  });
});

describe("capture draft checks", () => {
  const draft = { ...emptyDraft, title: "Hello" };

  it("requires a title and bounds its length", () => {
    expect(validateDraft({ ...draft, title: " " }).title).toBeDefined();
    expect(
      validateDraft({ ...draft, title: "x".repeat(301) }).title
    ).toBeDefined();
    expect(validateDraft(draft)).toEqual({});
  });

  it("flags a deadline before the planned date and impossible dates", () => {
    expect(
      validateDraft({
        ...draft,
        startDate: "2026-12-10",
        dueDate: "2026-12-09"
      }).dueDate
    ).toBeDefined();
    expect(validateDraft({ ...draft, dueDate: "2026-13-01" }).dueDate).toBe(
      "Enter a real date."
    );
    expect(
      validateDraft({
        ...draft,
        startDate: "2026-12-09",
        dueDate: "2026-12-09"
      })
    ).toEqual({});
  });

  it("detects a changed draft", () => {
    expect(draftIsDirty(emptyDraft, emptyDraft)).toBe(false);
    expect(draftIsDirty(draft, emptyDraft)).toBe(true);
  });
});

describe("contextual capture defaults", () => {
  it("suggests nothing on Today, Inbox, Tasks and Calendar", () => {
    for (const path of ["/", "/inbox", "/tasks", "/calendar", "/notes"]) {
      const found = captureDefaultsFor(path, params(""));
      expect(found.startDate).toBeUndefined();
      expect(found.dueDate).toBeUndefined();
      expect(found.projectId).toBeUndefined();
    }
  });

  it("suggests the project being viewed", () => {
    const found = captureDefaultsFor("/projects", params("edit=proj_9"));
    expect(found.projectId).toBe("proj_9");
    expect(found.reasons.projectId).toBeDefined();
    expect(draftFromDefaults(found).projectId).toBe("proj_9");
  });

  it("suggests the planning day only when one is in the address", () => {
    expect(
      captureDefaultsFor("/planning", params("")).startDate
    ).toBeUndefined();
    expect(
      captureDefaultsFor("/planning", params("date=2026-12-09")).startDate
    ).toBe("2026-12-09");
    expect(
      captureDefaultsFor("/planning", params("date=garbage")).startDate
    ).toBeUndefined();
  });

  it("carries a calendar day on /tasks as a deadline suggestion", () => {
    expect(captureDefaultsFor("/tasks", params("due=2026-12-09")).dueDate).toBe(
      "2026-12-09"
    );
  });

  it("rejects an identifier that is not safe", () => {
    expect(
      captureDefaultsFor("/projects", params("edit=../etc")).projectId
    ).toBeUndefined();
  });
});
