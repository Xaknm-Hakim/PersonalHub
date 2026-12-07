/**
 * Pure helpers for the Workbench contextual inspector. Selection lives in the
 * URL (`?edit=<id>` to inspect, `?new=1` to create) next to the list filters,
 * so opening or closing the inspector never drops the working context and
 * browser history moves between selections.
 */
export type RawParams =
  | URLSearchParams
  | Record<string, string | string[] | undefined>;

const selectionKeys = new Set(["edit", "new", "reset"]);

function entries(params: RawParams): [string, string][] {
  if (params instanceof URLSearchParams) return [...params.entries()];
  const result: [string, string][] = [];
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") result.push([key, first]);
  }
  return result;
}

export type InspectorSelection =
  | { mode: "closed" }
  | { mode: "edit"; id: string }
  | { mode: "create" };

/** `edit` wins over `new` when both are present. */
export function inspectorSelection(params: RawParams): InspectorSelection {
  const map = new Map(entries(params));
  const edit = map.get("edit")?.trim();
  if (edit) return { mode: "edit", id: edit };
  if (map.get("new") === "1") return { mode: "create" };
  return { mode: "closed" };
}

/**
 * Link to a workspace that keeps every current list parameter and changes only
 * the selection: an id to inspect, "new" to create, or null to close.
 */
export function workspaceHref(
  base: string,
  params: RawParams,
  selection: { edit: string } | "new" | null
): string {
  const query = new URLSearchParams();
  for (const [key, value] of entries(params)) {
    if (!selectionKeys.has(key) && value !== "") query.set(key, value);
  }
  if (selection === "new") query.set("new", "1");
  else if (selection) query.set("edit", selection.edit);
  const text = query.toString();
  return text ? `${base}?${text}` : base;
}

/** Only a path inside one workspace, so a return link can never leave the app. */
export function safeWorkspaceReturn(
  value: string | null | undefined,
  base: string
): string {
  if (!value || !value.startsWith(base)) return base;
  const rest = value.slice(base.length);
  return rest === "" || /^\?[^#\s]*$/.test(rest) ? value : base;
}

/** Workspaces that host the shared inspector, so a delete can return to the page it came from. */
const inspectorHosts = ["/planning", "/calendar", "/inbox", "/"];

/**
 * Like safeWorkspaceReturn, but a delete started in the inspector may also
 * return to another Workbench workspace that hosts it. Anything else, such as
 * an external URL or a path with a fragment, falls back to the module base.
 */
export function safeInspectorReturn(
  value: string | null | undefined,
  base: string
): string {
  if (!value) return base;
  const query = value.indexOf("?");
  const path = query === -1 ? value : value.slice(0, query);
  const rest = query === -1 ? "" : value.slice(query);
  if (path !== base && !inspectorHosts.includes(path)) return base;
  return rest === "" || /^\?[^#\s]*$/.test(rest) ? value : base;
}
