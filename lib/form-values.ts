// Shared helpers for keeping a submitted form's values after a failed save.
// The server action returns the raw submitted values; the form reads them back
// as defaultValue so React's automatic form reset (after an action) shows the
// user's draft instead of the saved record.

export type SubmittedValues = Record<string, string | string[]>;

export function submittedValues(form: FormData): SubmittedValues {
  return Object.fromEntries(
    [...new Set(form.keys())].map((name) => {
      const all = form.getAll(name).map(String);
      return [name, all.length > 1 ? all : (all[0] ?? "")];
    })
  );
}

/** Returns the submitted string for `name` when present, else the fallback. */
export function savedValue(
  values: SubmittedValues | undefined,
  name: string,
  fallback = ""
): string {
  const value = values?.[name];
  return typeof value === "string" ? value : fallback;
}

/** Returns the submitted checkbox values, or undefined when none were submitted. */
export function savedList(
  values: SubmittedValues | undefined,
  name: string
): string[] | undefined {
  const value = values?.[name];
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return value ? [value] : [];
  return undefined;
}
