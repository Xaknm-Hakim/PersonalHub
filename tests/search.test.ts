import { describe, expect, it } from "vitest";
import {
  MAX_QUERY_LENGTH,
  MIN_QUERY_LENGTH,
  PER_TYPE_LIMIT,
  TOTAL_LIMIT,
  actionsFor,
  assignmentContext,
  capResults,
  dayLabel,
  hitHref,
  noteInspectorHref,
  nextActionIndex,
  noteContext,
  normalizeSearchQuery,
  projectContext,
  taskContext,
  type SearchEntityType,
  type SearchHit
} from "@/lib/search";

const hits = (type: SearchEntityType, count: number): SearchHit[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `${type}-${i}`,
    type,
    title: `${type} ${i}`,
    context: "",
    href: hitHref(type, `${type}-${i}`),
    actions: []
  }));

describe("search query", () => {
  it("collapses whitespace and trims", () => {
    expect(normalizeSearchQuery("  sample   task  ")).toBe("sample task");
  });

  it("refuses queries shorter than the minimum and non-strings", () => {
    expect(normalizeSearchQuery("a")).toBeNull();
    expect(normalizeSearchQuery("   ")).toBeNull();
    expect(normalizeSearchQuery(undefined)).toBeNull();
    expect(normalizeSearchQuery(42)).toBeNull();
    expect(normalizeSearchQuery("ab")).toBe("ab");
    expect(MIN_QUERY_LENGTH).toBe(2);
  });

  it("bounds the query length", () => {
    expect(normalizeSearchQuery("x".repeat(500))).toHaveLength(
      MAX_QUERY_LENGTH
    );
  });
});

describe("search result bounds", () => {
  it("caps every type at the per-type limit", () => {
    const result = capResults({
      task: hits("task", 50),
      assignment: [],
      project: [],
      note: []
    });
    expect(result).toHaveLength(PER_TYPE_LIMIT);
  });

  it("caps the whole list at the total limit", () => {
    const result = capResults({
      task: hits("task", 50),
      assignment: hits("assignment", 50),
      project: hits("project", 50),
      note: hits("note", 50)
    });
    expect(result).toHaveLength(TOTAL_LIMIT);
  });

  it("keeps every type represented when the total trims the list", () => {
    const result = capResults({
      task: hits("task", 8),
      assignment: hits("assignment", 8),
      project: hits("project", 8),
      note: hits("note", 8)
    });
    for (const type of ["task", "assignment", "project", "note"])
      expect(result.some((hit) => hit.type === type)).toBe(true);
    // 4 x 8 = 32 rows trimmed to 30: the last types lose their final row.
    expect(result.filter((hit) => hit.type === "note")).toHaveLength(7);
  });

  it("groups results by type in a fixed order", () => {
    const result = capResults({
      task: hits("task", 2),
      assignment: hits("assignment", 2),
      project: hits("project", 2),
      note: hits("note", 2)
    });
    expect(result.map((hit) => hit.type)).toEqual([
      "task",
      "task",
      "assignment",
      "assignment",
      "project",
      "project",
      "note",
      "note"
    ]);
  });
});

describe("search result shaping", () => {
  it("opens each type in its workspace inspector", () => {
    expect(hitHref("task", "t1")).toBe("/tasks?edit=t1");
    expect(hitHref("assignment", "a1")).toBe("/assignments?edit=a1");
    expect(hitHref("project", "p1")).toBe("/projects?edit=p1");
    expect(hitHref("note", "n1")).toBe("/notes?edit=n1");
  });

  it("opens a note beside the current page and keeps its context", () => {
    expect(noteInspectorHref("/", "", "n1")).toBe("/?edit=n1");
    expect(noteInspectorHref("/planning", "?date=2026-12-07&q=lab", "n1")).toBe(
      "/planning?date=2026-12-07&q=lab&edit=n1"
    );
    expect(noteInspectorHref("/tasks", "?edit=t1&status=todo", "n1")).toBe(
      "/tasks?edit=n1&status=todo"
    );
    expect(noteInspectorHref("/calendar", "?new=1&due=2026-12-09", "n1")).toBe(
      "/calendar?edit=n1"
    );
  });

  it("keeps the Notes deep link and uses it outside inspector hosts", () => {
    expect(noteInspectorHref("/notes", "?tag=x", "n1")).toBe(
      "/notes?tag=x&edit=n1"
    );
    expect(noteInspectorHref("/timeline", "", "n1")).toBe("/notes?edit=n1");
    expect(noteInspectorHref("/settings", "?a=b", "n1")).toBe("/notes?edit=n1");
  });

  it("encodes ids in links", () => {
    expect(hitHref("task", "a b&c")).toBe("/tasks?edit=a%20b%26c");
  });

  it("offers Complete and Plan only for open tasks", () => {
    expect(actionsFor("task", "todo")).toEqual(["complete", "plan-today"]);
    expect(actionsFor("task", "doing")).toEqual(["complete", "plan-today"]);
    expect(actionsFor("task", "done")).toEqual([]);
    expect(actionsFor("task", "cancelled")).toEqual([]);
    expect(actionsFor("assignment", "in_progress")).toEqual([]);
    expect(actionsFor("project")).toEqual([]);
    expect(actionsFor("note")).toEqual([]);
  });

  it("describes a task by project, status and dates", () => {
    expect(
      taskContext({
        status: "in_progress",
        startDate: "2026-12-08",
        dueDate: "2026-12-10",
        project: "Website"
      })
    ).toBe("Website · In progress · Deadline 10 Dec · Planned 8 Dec");
    expect(
      taskContext({
        status: "todo",
        startDate: null,
        dueDate: null,
        project: null
      })
    ).toBe("Todo");
  });

  it("describes an assignment by course code and deadline", () => {
    expect(
      assignmentContext({
        courseCode: "CS101",
        status: "not_started",
        deadline: "2026-12-12"
      })
    ).toBe("CS101 · Not started · Due 12 Dec");
  });

  it("describes projects and notes", () => {
    expect(projectContext({ status: "active", type: "event_ops" })).toBe(
      "Active · Event ops"
    );
    expect(noteContext({ project: "Lab", body: "  line\n two  " })).toBe(
      "Lab · line two"
    );
    expect(noteContext({ project: null, body: "x".repeat(200) })).toHaveLength(
      60
    );
  });

  it("ignores a malformed day", () => {
    expect(dayLabel("soon")).toBeNull();
    expect(dayLabel(null)).toBeNull();
  });
});

describe("contextual action cursor", () => {
  it("moves within the actions and stays in range", () => {
    expect(nextActionIndex(-1, 2, 1)).toBe(0);
    expect(nextActionIndex(0, 2, 1)).toBe(1);
    expect(nextActionIndex(1, 2, 1)).toBe(1);
    expect(nextActionIndex(0, 2, -1)).toBe(-1);
    expect(nextActionIndex(-1, 2, -1)).toBe(-1);
  });

  it("stays on the result when it has no actions", () => {
    expect(nextActionIndex(-1, 0, 1)).toBe(-1);
  });
});
