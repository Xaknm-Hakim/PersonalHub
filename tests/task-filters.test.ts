import { describe, expect, it } from "vitest";
import {
  hasExplicitTaskFilters,
  parseTaskFilters,
  planTaskFilterPersistence,
  sanitizeStoredTaskFilters,
  sortTasks,
  taskFilterQuery,
  tasksHref
} from "@/features/tasks/filters";

describe("task filter params", () => {
  it("keeps valid values and drops unknown ones", () => {
    expect(
      parseTaskFilters(
        {
          q: "  report ",
          status: "doing",
          priority: "nope",
          tagId: "t1",
          sort: "priority"
        },
        ["t1"]
      )
    ).toEqual({
      q: "report",
      status: "doing",
      priority: undefined,
      tagId: "t1",
      sort: "priority"
    });
    expect(parseTaskFilters({ tagId: "deleted" }, ["t1"]).tagId).toBe(
      undefined
    );
    expect(parseTaskFilters({ sort: "bogus" }).sort).toBe("due");
    expect(parseTaskFilters({ status: ["todo", "done"] }).status).toBe("todo");
  });

  it("builds canonical queries without empty or default values", () => {
    expect(
      taskFilterQuery(
        parseTaskFilters({ q: "", status: "todo", sort: "due", priority: "" })
      )
    ).toBe("status=todo");
    expect(taskFilterQuery(parseTaskFilters({}))).toBe("");
  });

  it("keeps filters on edit and cancel links", () => {
    const filters = parseTaskFilters({
      status: "todo",
      q: "a b",
      sort: "title"
    });
    expect(tasksHref(filters, { edit: "abc" })).toBe(
      "/tasks?q=a+b&status=todo&sort=title&edit=abc"
    );
    expect(tasksHref(filters)).toBe("/tasks?q=a+b&status=todo&sort=title");
    expect(tasksHref(parseTaskFilters({}), { edit: "abc" })).toBe(
      "/tasks?edit=abc"
    );
  });

  it("treats empty submitted params as an explicit choice", () => {
    expect(hasExplicitTaskFilters({ status: "" })).toBe(true);
    expect(hasExplicitTaskFilters({ edit: "x" })).toBe(false);
    expect(hasExplicitTaskFilters(new URLSearchParams("q="))).toBe(true);
  });

  it("sanitises stored filters", () => {
    expect(sanitizeStoredTaskFilters("status=done&evil=1&priority=x")).toBe(
      "status=done"
    );
    expect(sanitizeStoredTaskFilters(null)).toBe("");
    expect(sanitizeStoredTaskFilters("q=" + "x".repeat(2000))).toBe("");
  });
});

describe("task filter persistence plan", () => {
  const base = { query: "", explicit: false, reset: false, stored: null };

  it("restores saved filters on a bare /tasks visit, keeping edit mode", () => {
    expect(
      planTaskFilterPersistence({ ...base, stored: "status=todo" })
    ).toEqual({ storage: "keep", replace: "/tasks?status=todo" });
    expect(
      planTaskFilterPersistence({
        ...base,
        stored: "status=todo",
        edit: "abc"
      })
    ).toEqual({ storage: "keep", replace: "/tasks?status=todo&edit=abc" });
  });

  it("does nothing on a bare visit with nothing saved", () => {
    expect(planTaskFilterPersistence(base)).toEqual({ storage: "keep" });
  });

  it("saves explicit filters and clears an explicit empty selection", () => {
    expect(
      planTaskFilterPersistence({
        ...base,
        explicit: true,
        query: "priority=high"
      })
    ).toEqual({ storage: "set" });
    expect(
      planTaskFilterPersistence({
        ...base,
        explicit: true,
        stored: "priority=high"
      })
    ).toEqual({ storage: "remove" });
  });

  it("reset clears saved filters and returns to the bare list", () => {
    expect(
      planTaskFilterPersistence({
        ...base,
        reset: true,
        stored: "status=todo"
      })
    ).toEqual({ storage: "remove", replace: "/tasks" });
  });
});

describe("sortTasks", () => {
  const t = (title: string, priority: string, created: number) => ({
    title,
    priority,
    createdAt: new Date(created),
    dueDate: null
  });
  const tasks = [t("b", "low", 1), t("A", "urgent", 3), t("c", "high", 2)];

  it("keeps service order for due date", () => {
    expect(sortTasks(tasks, "due")).toBe(tasks);
  });
  it("sorts by priority, newest and title", () => {
    expect(sortTasks(tasks, "priority").map((x) => x.title)).toEqual([
      "A",
      "c",
      "b"
    ]);
    expect(sortTasks(tasks, "created").map((x) => x.title)).toEqual([
      "A",
      "c",
      "b"
    ]);
    expect(sortTasks(tasks, "title").map((x) => x.title)).toEqual([
      "A",
      "b",
      "c"
    ]);
  });
});
