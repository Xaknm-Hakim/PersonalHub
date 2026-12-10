import { isTaskClosed } from "@/lib/domain/status";

/**
 * Pure rules for the command palette's cross-entity search: how a query is
 * accepted, how many rows each type and the whole list may return, and how rows
 * are shaped for display. The database query lives in features/search.
 */
export const searchEntityTypes = [
  "task",
  "assignment",
  "project",
  "note"
] as const;
export type SearchEntityType = (typeof searchEntityTypes)[number];

export const searchTypeLabels: Record<SearchEntityType, string> = {
  task: "Task",
  assignment: "Assignment",
  project: "Project",
  note: "Note"
};

/** Shortest query that is searched. Shorter text only filters commands. */
export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 100;
export const PER_TYPE_LIMIT = 8;
export const TOTAL_LIMIT = 30;

export type SearchAction = "complete" | "plan-today";

export type SearchHit = {
  id: string;
  type: SearchEntityType;
  title: string;
  /** Short context: project, course code, deadline or status. */
  context: string;
  /** Where Enter opens the item (its workspace with the inspector). */
  href: string;
  /** Contextual actions beyond opening. Never destructive. */
  actions: SearchAction[];
};

/** Trims, collapses whitespace and bounds length. Null when too short to search. */
export function normalizeSearchQuery(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const text = input.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_LENGTH);
  return text.length >= MIN_QUERY_LENGTH ? text : null;
}

const workspaceFor: Record<SearchEntityType, string> = {
  task: "/tasks",
  assignment: "/assignments",
  project: "/projects",
  note: "/notes"
};

/** The workspace route that opens an item in its inspector. */
export function hitHref(type: SearchEntityType, id: string): string {
  return `${workspaceFor[type]}?edit=${encodeURIComponent(id)}`;
}

/** Workspaces whose inspector can show a note beside the page's own content. */
const noteHosts = new Set([
  "/",
  "/inbox",
  "/planning",
  "/calendar",
  "/tasks",
  "/projects",
  "/assignments",
  "/notes"
]);

/**
 * Where a note opens. On a Workbench workspace that hosts the inspector it
 * stays on the current page and only sets `?edit=`, keeping the day, filters
 * and view. Anywhere else it falls back to the Notes workspace deep link.
 */
export function noteInspectorHref(
  pathname: string,
  search: string,
  id: string
): string {
  if (!noteHosts.has(pathname)) return hitHref("note", id);
  const query = new URLSearchParams(search);
  query.delete("new");
  query.delete("due");
  query.delete("start");
  query.set("edit", id);
  return `${pathname}?${query.toString()}`;
}

/** Complete and plan are offered only for open tasks. */
export function actionsFor(type: SearchEntityType, status?: string) {
  if (type !== "task" || !status || isTaskClosed(status)) return [];
  return ["complete", "plan-today"] as SearchAction[];
}

const statusWords = (status: string) =>
  status.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function dayLabel(day: string | null | undefined): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC"
  });
}

const join = (parts: (string | null | undefined | false)[]) =>
  parts.filter(Boolean).join(" · ");

export function taskContext(task: {
  status: string;
  startDate: string | null;
  dueDate: string | null;
  project: string | null;
}) {
  const due = dayLabel(task.dueDate);
  const start = dayLabel(task.startDate);
  return join([
    task.project,
    statusWords(task.status),
    due && `Deadline ${due}`,
    start && `Planned ${start}`
  ]);
}

export function assignmentContext(a: {
  courseCode: string;
  status: string;
  deadline: string | null;
}) {
  const due = dayLabel(a.deadline);
  return join([a.courseCode, statusWords(a.status), due && `Due ${due}`]);
}

export function projectContext(p: { status: string; type: string }) {
  return join([statusWords(p.status), statusWords(p.type)]);
}

export function noteContext(n: { project: string | null; body: string }) {
  const snippet = n.body.replace(/\s+/g, " ").trim().slice(0, 60);
  return join([n.project, snippet]);
}

/**
 * Applies the per-type and total bounds. Types are taken in rotation so one
 * type with many matches cannot push every other type off the list.
 */
export function capResults(
  groups: Record<SearchEntityType, SearchHit[]>,
  perType = PER_TYPE_LIMIT,
  total = TOTAL_LIMIT
): SearchHit[] {
  const capped = searchEntityTypes.map((type) =>
    groups[type].slice(0, perType)
  );
  const taken = new Set<SearchHit>();
  for (let round = 0; taken.size < total; round += 1) {
    let added = false;
    for (const list of capped) {
      if (taken.size >= total) break;
      if (round < list.length) {
        taken.add(list[round]);
        added = true;
      }
    }
    if (!added) break;
  }
  // Display order stays grouped by type, in the fixed type order.
  return capped.flat().filter((hit) => taken.has(hit));
}

export type SearchResponse =
  | { ok: true; query: string; results: SearchHit[]; today: string }
  | { ok: false; message: string };

/**
 * Moves the contextual-action cursor within the active result. -1 means the
 * result itself; 0..count-1 are its actions. It never leaves that range.
 */
export function nextActionIndex(
  current: number,
  count: number,
  direction: 1 | -1
): number {
  if (count <= 0) return -1;
  return Math.max(-1, Math.min(count - 1, current + direction));
}

export const searchActionLabels: Record<SearchAction, string> = {
  complete: "Complete",
  "plan-today": "Plan for today"
};
