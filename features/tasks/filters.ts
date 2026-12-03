import { priorities, taskStatuses } from "@/lib/domain/status";

/**
 * Task list filters live in the URL so that server-rendered results, the
 * filter controls and any link back to the list all read the same state.
 * This module is pure so it can be shared by the server page and the client
 * persistence component.
 */
export const taskSorts = ["due", "priority", "created", "title"] as const;
export type TaskSort = (typeof taskSorts)[number];
export const defaultTaskSort: TaskSort = "due";
export const taskSortLabels: Record<TaskSort, string> = {
  due: "Due date",
  priority: "Priority",
  created: "Newest first",
  title: "Title A–Z"
};

export const taskFilterKeys = [
  "q",
  "status",
  "priority",
  "tagId",
  "sort"
] as const;
export type TaskListFilters = {
  q?: string;
  status?: string;
  priority?: string;
  tagId?: string;
  sort: TaskSort;
};

/** localStorage key for the last-used filter query string. */
export const taskFilterStorageKey = "personalhub:tasks:filters";

type RawParams =
  | URLSearchParams
  | Record<string, string | string[] | undefined>;

function read(params: RawParams, key: string) {
  const value =
    params instanceof URLSearchParams ? params.get(key) : params[key];
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" ? first.trim() : "";
}

const oneOf = <T extends string>(list: readonly T[], value: string) =>
  (list as readonly string[]).includes(value) ? (value as T) : undefined;

/**
 * Normalises raw search params. Unknown values are dropped rather than passed
 * to the query, so the controls never show "All" while the list is filtered by
 * a value the controls cannot display.
 */
export function parseTaskFilters(
  params: RawParams,
  tagIds?: readonly string[]
): TaskListFilters {
  const q = read(params, "q").slice(0, 200);
  const tagId = read(params, "tagId");
  return {
    q: q || undefined,
    status: oneOf(taskStatuses, read(params, "status")),
    priority: oneOf(priorities, read(params, "priority")),
    tagId: tagId && (!tagIds || tagIds.includes(tagId)) ? tagId : undefined,
    sort: oneOf(taskSorts, read(params, "sort")) ?? defaultTaskSort
  };
}

/** True when the URL states filters explicitly, even if every value is empty. */
export function hasExplicitTaskFilters(params: RawParams) {
  return taskFilterKeys.some((key) =>
    params instanceof URLSearchParams
      ? params.has(key)
      : params[key] !== undefined
  );
}

/** Canonical query string (without "?") holding only non-default values. */
export function taskFilterQuery(filters: Partial<TaskListFilters>) {
  const out = new URLSearchParams();
  for (const key of taskFilterKeys) {
    const value = filters[key];
    if (!value || (key === "sort" && value === defaultTaskSort)) continue;
    out.set(key, value);
  }
  return out.toString();
}

/** Link to the task list that keeps the active filters, optionally in edit mode. */
export function tasksHref(
  filters: Partial<TaskListFilters>,
  extra: { edit?: string } = {}
) {
  const query = new URLSearchParams(taskFilterQuery(filters));
  if (extra.edit) query.set("edit", extra.edit);
  const text = query.toString();
  return text ? `/tasks?${text}` : "/tasks";
}

/** Validates a stored query string; returns the canonical form or "". */
export function sanitizeStoredTaskFilters(stored: string | null | undefined) {
  if (!stored || stored.length > 1000) return "";
  return taskFilterQuery(parseTaskFilters(new URLSearchParams(stored)));
}

const priorityRank: Record<string, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3
};

type SortableTask = {
  title: string;
  priority: string;
  createdAt: Date;
  dueDate: Date | null;
};

/**
 * Applies the chosen sort in memory. The service already returns tasks by due
 * date, so "due" keeps that order; Array.prototype.sort is stable, so ties in
 * other sorts fall back to due date.
 */
export function sortTasks<T extends SortableTask>(tasks: T[], sort: TaskSort) {
  if (sort === "due") return tasks;
  const copy = [...tasks];
  if (sort === "priority")
    copy.sort(
      (a, b) =>
        (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9)
    );
  else if (sort === "created")
    copy.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  else
    copy.sort((a, b) =>
      a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
    );
  return copy;
}

export type TaskFilterPersistencePlan = {
  /** What to do with the saved filters: write `query`, remove them, or leave them. */
  storage: "set" | "remove" | "keep";
  /** Client-side replace target, if the URL should change. */
  replace?: string;
};

/**
 * Decides how the browser-side filter memory reacts to the current URL.
 * Kept pure so the restore/reset rules are unit tested without a DOM.
 */
export function planTaskFilterPersistence(input: {
  query: string;
  explicit: boolean;
  reset: boolean;
  edit?: string;
  stored: string | null | undefined;
}): TaskFilterPersistencePlan {
  if (input.reset) return { storage: "remove", replace: "/tasks" };
  if (input.explicit) return { storage: input.query ? "set" : "remove" };
  const saved = sanitizeStoredTaskFilters(input.stored);
  if (!saved) return { storage: "keep" };
  const next = new URLSearchParams(saved);
  if (input.edit) next.set("edit", input.edit);
  return { storage: "keep", replace: `/tasks?${next}` };
}
