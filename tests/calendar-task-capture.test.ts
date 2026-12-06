import { describe, expect, it } from "vitest";
import {
  applyTaskFilterPersistence,
  planTaskFilterPersistence
} from "@/features/tasks/filters";
import { agendaDays, agendaGroups, parseDay } from "@/lib/calendar-view";

const base = { query: "", explicit: false, reset: false };

describe("calendar to tasks capture with saved filters", () => {
  it("restores saved filters around a calendar due date and keeps the capture hash", () => {
    const plan = planTaskFilterPersistence({
      ...base,
      due: "2027-01-01",
      hash: "#quick-title",
      stored: "status=todo&q=alpha"
    });
    expect(plan.replace).toBe(
      "/tasks?q=alpha&status=todo&due=2027-01-01#quick-title"
    );
  });

  it("keeps the saved filters and the open editor together with the due date", () => {
    const plan = planTaskFilterPersistence({
      ...base,
      due: "2027-01-01",
      edit: "task-9",
      hash: "#quick-title",
      stored: "status=todo&q=alpha"
    });
    const url = new URL(plan.replace!, "http://localhost");
    expect(url.searchParams.get("q")).toBe("alpha");
    expect(url.searchParams.get("status")).toBe("todo");
    expect(url.searchParams.get("due")).toBe("2027-01-01");
    expect(url.searchParams.get("edit")).toBe("task-9");
    expect(url.hash).toBe("#quick-title");
  });

  it("does not change the URL when a due date arrives with explicit filters", () => {
    const plan = planTaskFilterPersistence({
      ...base,
      explicit: true,
      query: "q=beta",
      due: "2027-01-01",
      hash: "#quick-title",
      stored: "status=todo"
    });
    expect(plan.replace).toBeUndefined();
    expect(plan.storage).toBe("set");
  });

  it("writes the replacement URL through the apply step", () => {
    const writes: string[] = [];
    const store = {
      getItem: () => "q=alpha",
      setItem: () => undefined,
      removeItem: () => undefined
    };
    applyTaskFilterPersistence(
      { ...base, due: "2027-01-01", hash: "#quick-title" },
      store,
      (href) => writes.push(href),
      { suppressRestore: false }
    );
    expect(writes).toEqual(["/tasks?q=alpha&due=2027-01-01#quick-title"]);
  });

  it("rejects due values that only look like dates", () => {
    expect(parseDay("2027-02-30")).toBeNull();
    expect(parseDay("2027-13-01")).toBeNull();
    expect(parseDay("2027-01-01")).not.toBeNull();
  });
});

describe("mobile agenda keeps empty days", () => {
  it("lists every day of the month without grid padding, including empty days", () => {
    const anchor = parseDay("2027-02-10")!;
    const days = agendaDays("month", anchor);
    expect(days).toHaveLength(28);
    const groups = agendaGroups(days, [{ date: "2027-02-14" }]);
    expect(groups).toHaveLength(28);
    expect(groups.find((g) => g.key === "2027-02-03")!.items).toHaveLength(0);
  });

  it("lists every day of a week, including empty ones", () => {
    const groups = agendaGroups(
      agendaDays("week", parseDay("2026-12-30")!),
      []
    );
    expect(groups.map((g) => g.key)).toEqual([
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02"
    ]);
  });
});
