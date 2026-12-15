import type { RawParams } from "@/lib/workbench-inspector";

/**
 * Workspace context helpers for the Planning Desk and Calendar. The selected
 * day, filters and inspector selection all live in the URL, so every link is
 * built from the current parameters plus an explicit patch. Pure functions.
 */
function pairs(params: RawParams): [string, string][] {
  if (params instanceof URLSearchParams) return [...params.entries()];
  const result: [string, string][] = [];
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") result.push([key, first]);
  }
  return result;
}

/**
 * Keeps every current parameter and applies the patch: a string sets a
 * parameter, null removes it. Empty values are dropped.
 */
export function patchHref(
  base: string,
  params: RawParams,
  patch: Record<string, string | null>
): string {
  const query = new URLSearchParams();
  for (const [key, value] of pairs(params)) {
    if (value !== "" && !(key in patch)) query.set(key, value);
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value !== null && value !== "") query.set(key, value);
  }
  const text = query.toString();
  return text ? `${base}?${text}` : base;
}

/** The selection parameters the inspector reads and a day prefill may add. */
const inspectorKeys = {
  edit: null,
  new: null,
  due: null,
  start: null
} as const;

/** The workspace without any open inspector. */
export function closedHref(base: string, params: RawParams): string {
  return patchHref(base, params, inspectorKeys);
}

/** Opens one item in the inspector, keeping date, view and filters. */
export function inspectHref(
  base: string,
  params: RawParams,
  id: string
): string {
  return patchHref(base, params, { ...inspectorKeys, edit: id });
}

/** Opens the New task inspector, optionally prefilled with a planned or due day. */
export function newTaskHref(
  base: string,
  params: RawParams,
  prefill: { start?: string; due?: string } = {}
): string {
  return patchHref(base, params, {
    ...inspectorKeys,
    new: "1",
    ...(prefill.start ? { start: prefill.start } : {}),
    ...(prefill.due ? { due: prefill.due } : {})
  });
}

const dayKey = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar day in YYYY-MM-DD form. */
export function isDayKey(value: unknown): value is string {
  if (typeof value !== "string" || !dayKey.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

/** Adds whole days to a day key, using UTC so month and year boundaries are exact. */
export function shiftDayKey(value: string, days: number): string {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const weekdays = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday"
];
const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];
const at = (value: string) => new Date(`${value}T00:00:00.000Z`);

/** "Tuesday 8 December 2026", independent of the viewer's time zone. */
export function formatDayLong(value: string) {
  const d = at(value);
  return `${weekdays[d.getUTCDay()]} ${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** "Tue 8 Dec", independent of the viewer's time zone. */
export function formatDayShort(value: string) {
  const d = at(value);
  return `${weekdays[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()} ${months[d.getUTCMonth()].slice(0, 3)}`;
}
