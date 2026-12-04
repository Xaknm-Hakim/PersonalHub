import { describe, expect, it, vi } from "vitest";
import {
  applyTaskFilterPersistence,
  hasExplicitTaskFilters,
  maxTaskSearchLength,
  parseTaskFilters,
  planTaskFilterPersistence,
  sanitizeStoredTaskFilters,
  sortTasks,
  taskFilterQuery,
  taskFilterStorageKey,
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
    expect(sanitizeStoredTaskFilters("q=" + "x".repeat(5000))).toBe("");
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

describe("Unicode searches", () => {
  const samples = {
    cjk: "日本語の検索".repeat(40),
    emoji: "👩‍💻🚀".repeat(80),
    accents: "café naïve résumé ".repeat(15),
    rtl: "مرحبا بالعالم ".repeat(20)
  };

  for (const [name, raw] of Object.entries(samples)) {
    it(`round-trips a full-length ${name} search through storage`, () => {
      const filters = parseTaskFilters({ q: raw, status: "todo" });
      expect(Array.from(filters.q ?? "").length).toBeLessThanOrEqual(
        maxTaskSearchLength
      );
      const query = taskFilterQuery(filters);
      // What the browser stores is the server's canonical query.
      expect(sanitizeStoredTaskFilters(query)).toBe(query);
      expect(
        parseTaskFilters(new URLSearchParams(sanitizeStoredTaskFilters(query)))
      ).toEqual(filters);
    });
  }

  it("keeps a 200-character search whose encoding exceeds 1,000 chars", () => {
    const q = "検".repeat(maxTaskSearchLength);
    const query = taskFilterQuery(parseTaskFilters({ q }));
    expect(query.length).toBeGreaterThan(1000);
    expect(
      parseTaskFilters(new URLSearchParams(sanitizeStoredTaskFilters(query))).q
    ).toBe(q);
  });

  it("truncates by code point without splitting surrogate pairs", () => {
    const q = parseTaskFilters({ q: "a" + "😀".repeat(300) }).q ?? "";
    expect(Array.from(q)).toHaveLength(maxTaskSearchLength);
    expect(q).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(q.endsWith("😀")).toBe(true);
  });

  it("drops oversized tag ids", () => {
    expect(parseTaskFilters({ tagId: "x".repeat(500) }).tagId).toBe(undefined);
  });
});

describe("deleted saved tags", () => {
  it("restores the saved URL, then the server's canonical query replaces it", () => {
    const stored = "status=todo&tagId=deleted-tag";
    expect(
      planTaskFilterPersistence({
        query: "",
        explicit: false,
        reset: false,
        stored
      }).replace
    ).toBe("/tasks?status=todo&tagId=deleted-tag");
    // On that URL the page validates tags and drops the missing one.
    const filters = parseTaskFilters(new URLSearchParams(stored), ["live"]);
    expect(filters.tagId).toBe(undefined);
    const query = taskFilterQuery(filters);
    expect(query).toBe("status=todo");
    expect(
      planTaskFilterPersistence({
        query,
        explicit: true,
        reset: false,
        stored
      })
    ).toEqual({ storage: "set" });
  });

  it("clears storage when the deleted tag was the only filter", () => {
    const filters = parseTaskFilters({ tagId: "deleted-tag" }, []);
    expect(
      planTaskFilterPersistence({
        query: taskFilterQuery(filters),
        explicit: true,
        reset: false,
        stored: "tagId=deleted-tag"
      })
    ).toEqual({ storage: "remove" });
  });
});

describe("applyTaskFilterPersistence with unavailable storage", () => {
  const blocked = () => {
    throw new DOMException("blocked", "SecurityError");
  };
  const throwing = {
    getItem: blocked,
    setItem: blocked,
    removeItem: blocked
  };
  function memoryStore(initial?: string) {
    const data = new Map<string, string>();
    if (initial !== undefined) data.set(taskFilterStorageKey, initial);
    return {
      data,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k)
    };
  }
  const input = { query: "", explicit: false, reset: false };

  it("reset still returns to bare /tasks when every storage call throws", () => {
    const replace = vi.fn();
    const memory = { suppressRestore: false };
    applyTaskFilterPersistence(
      { ...input, reset: true },
      throwing,
      replace,
      memory
    );
    expect(replace).toHaveBeenCalledWith("/tasks");
    expect(memory.suppressRestore).toBe(true);
  });

  it("reset still works when localStorage cannot even be accessed", () => {
    const replace = vi.fn();
    applyTaskFilterPersistence({ ...input, reset: true }, undefined, replace, {
      suppressRestore: false
    });
    expect(replace).toHaveBeenCalledWith("/tasks");
  });

  it("falls back to blanking the value when removeItem throws", () => {
    const store = memoryStore("status=todo");
    store.removeItem = blocked;
    const replace = vi.fn();
    const memory = { suppressRestore: false };
    applyTaskFilterPersistence(
      { ...input, reset: true },
      store,
      replace,
      memory
    );
    expect(store.data.get(taskFilterStorageKey)).toBe("");
    expect(memory.suppressRestore).toBe(false);
    replace.mockClear();
    applyTaskFilterPersistence(input, store, replace, memory);
    expect(replace).not.toHaveBeenCalled();
  });

  it("does not restore stale filters after a reset that could not clear them", () => {
    const store = memoryStore("status=todo");
    store.removeItem = blocked;
    store.setItem = blocked;
    const replace = vi.fn();
    const memory = { suppressRestore: false };
    applyTaskFilterPersistence(
      { ...input, reset: true },
      store,
      replace,
      memory
    );
    replace.mockClear();
    applyTaskFilterPersistence(input, store, replace, memory);
    expect(replace).not.toHaveBeenCalled();
  });

  it("saving explicit filters with throwing storage is harmless", () => {
    const replace = vi.fn();
    expect(() =>
      applyTaskFilterPersistence(
        { query: "status=todo", explicit: true, reset: false },
        throwing,
        replace,
        { suppressRestore: false }
      )
    ).not.toThrow();
    expect(replace).not.toHaveBeenCalled();
  });

  it("restores and resets normally with working storage", () => {
    const store = memoryStore();
    const replace = vi.fn();
    const memory = { suppressRestore: false };
    applyTaskFilterPersistence(
      { query: "q=%E6%A4%9C", explicit: true, reset: false },
      store,
      replace,
      memory
    );
    applyTaskFilterPersistence(input, store, replace, memory);
    expect(replace).toHaveBeenLastCalledWith("/tasks?q=%E6%A4%9C");
    applyTaskFilterPersistence(
      { ...input, reset: true },
      store,
      replace,
      memory
    );
    expect(store.data.has(taskFilterStorageKey)).toBe(false);
    replace.mockClear();
    applyTaskFilterPersistence(input, store, replace, memory);
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("browser preference storage", () => {
  it("never throws when localStorage is unavailable", async () => {
    const { readPreference, writePreference } =
      await import("@/lib/browser-storage");
    const original = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        get localStorage(): Storage {
          throw new DOMException("blocked", "SecurityError");
        }
      }
    });
    try {
      expect(readPreference("k")).toBe(null);
      expect(writePreference("k", "v")).toBe(false);
    } finally {
      if (original) Object.defineProperty(globalThis, "window", original);
      else delete (globalThis as { window?: unknown }).window;
    }
  });
});
