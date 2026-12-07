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

/** Longest search kept, in Unicode code points (not UTF-16 units or bytes). */
export const maxTaskSearchLength = 200;
const maxTagIdLength = 128;
/**
 * Upper bound for a stored query string. The worst case is a full search of
 * 4-byte characters (12 percent-encoded chars each) plus an encoded tag id and
 * the short keys, about 2,900 chars; this leaves headroom while still refusing
 * arbitrarily large values.
 */
export const maxStoredTaskFilterLength = 4096;

/** Truncates by code point so a surrogate pair is never split. */
function clampSearch(value: string) {
  const points = Array.from(value);
  return points.length > maxTaskSearchLength
    ? points.slice(0, maxTaskSearchLength).join("").trim()
    : value;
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
  const q = clampSearch(read(params, "q"));
  const rawTagId = read(params, "tagId");
  const tagId = rawTagId.length <= maxTagIdLength ? rawTagId : "";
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
  if (!stored || stored.length > maxStoredTaskFilterLength) return "";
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
  /** The inspector is open in create mode (`?new=1`). */
  create?: boolean;
  /** Validated calendar date from the page, kept through a restore. */
  due?: string;
  /** Fragment such as #quick-title, kept through a restore. */
  hash?: string;
  stored: string | null | undefined;
}): TaskFilterPersistencePlan {
  if (input.reset) return { storage: "remove", replace: "/tasks" };
  if (input.explicit) return { storage: input.query ? "set" : "remove" };
  const saved = sanitizeStoredTaskFilters(input.stored);
  if (!saved) return { storage: "keep" };
  const next = new URLSearchParams(saved);
  if (input.edit) next.set("edit", input.edit);
  else if (input.create) next.set("new", "1");
  if (input.due) next.set("due", input.due);
  return { storage: "keep", replace: `/tasks?${next}${input.hash ?? ""}` };
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Runs a storage call, treating any exception as "storage unavailable". */
function attempt<T>(run: () => T): { ok: true; value: T } | { ok: false } {
  try {
    return { ok: true, value: run() };
  } catch {
    return { ok: false };
  }
}

/**
 * Applies the persistence plan against a possibly broken Storage. Every
 * storage call is isolated, so a throwing getItem/setItem/removeItem never
 * stops the URL change; Reset in particular always returns to bare /tasks.
 *
 * `memory.suppressRestore` covers the case where saved filters could not be
 * cleared: it stops them being restored for the rest of this page session.
 */
export function applyTaskFilterPersistence(
  input: {
    query: string;
    explicit: boolean;
    reset: boolean;
    edit?: string;
    create?: boolean;
    due?: string;
    hash?: string;
  },
  store: StorageLike | undefined,
  replace: (href: string) => void,
  memory: { suppressRestore: boolean }
) {
  const read = store
    ? attempt(() => store.getItem(taskFilterStorageKey))
    : ({ ok: false } as const);
  const plan = planTaskFilterPersistence({
    ...input,
    stored: read.ok && !memory.suppressRestore ? read.value : null
  });
  if (plan.storage === "set") {
    const saved = store
      ? attempt(() => store.setItem(taskFilterStorageKey, input.query)).ok
      : false;
    // An older value may still be stored if this write failed.
    if (saved) memory.suppressRestore = false;
  } else if (plan.storage === "remove") {
    const removed = store
      ? attempt(() => store.removeItem(taskFilterStorageKey)).ok ||
        attempt(() => store.setItem(taskFilterStorageKey, "")).ok
      : true;
    // If the saved value may still be there, never restore it in this session.
    memory.suppressRestore = !removed;
  }
  if (plan.replace) replace(plan.replace);
  return plan;
}
