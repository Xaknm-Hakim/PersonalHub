import { isDayKey } from "@/lib/workbench-context";

/** Suggestions the capture overlay may offer from the page it opened over. */
export type CaptureDefaults = {
  startDate?: string;
  dueDate?: string;
  projectId?: string;
  /** Where each suggestion came from, in words, for the hint under the form. */
  reasons: Partial<Record<"startDate" | "dueDate" | "projectId", string>>;
};

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/;

/**
 * What the current workspace can honestly suggest, and nothing more:
 * - the project being inspected on Projects (?edit=<project id>),
 * - the planning day shown on the Planning Desk (?date=YYYY-MM-DD),
 * - a deadline day handed over by a calendar link (/tasks?due=YYYY-MM-DD).
 * Today, Inbox and every other workspace suggest nothing, so no date is ever
 * assigned the user did not see. Every suggestion can be cleared in the form.
 */
export function captureDefaultsFor(
  pathname: string,
  search: URLSearchParams
): CaptureDefaults {
  const result: CaptureDefaults = { reasons: {} };
  if (pathname === "/projects") {
    const id = search.get("edit");
    if (id && idPattern.test(id)) {
      result.projectId = id;
      result.reasons.projectId = "the project you are viewing";
    }
  }
  if (pathname === "/planning") {
    const date = search.get("date");
    if (isDayKey(date)) {
      result.startDate = date;
      result.reasons.startDate = "the planning day you are viewing";
    }
  }
  if (pathname === "/tasks") {
    const due = search.get("due");
    if (isDayKey(due)) {
      result.dueDate = due;
      result.reasons.dueDate = "the calendar day you chose";
    }
  }
  return result;
}

export type CaptureDraft = {
  title: string;
  startDate: string;
  dueDate: string;
  priority: string;
  projectId: string;
};

export const emptyDraft: CaptureDraft = {
  title: "",
  startDate: "",
  dueDate: "",
  priority: "medium",
  projectId: ""
};

export function draftFromDefaults(defaults: CaptureDefaults): CaptureDraft {
  return {
    ...emptyDraft,
    startDate: defaults.startDate ?? "",
    dueDate: defaults.dueDate ?? "",
    projectId: defaults.projectId ?? ""
  };
}

/** Client-side check that mirrors the server rules, so obvious mistakes cost no round trip. */
export function validateDraft(draft: CaptureDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!draft.title.trim()) errors.title = "Enter a title.";
  else if (draft.title.trim().length > 300)
    errors.title = "Use 300 characters or fewer.";
  if (draft.startDate && !isDayKey(draft.startDate))
    errors.startDate = "Enter a real date.";
  if (draft.dueDate && !isDayKey(draft.dueDate))
    errors.dueDate = "Enter a real date.";
  if (
    !errors.startDate &&
    !errors.dueDate &&
    draft.startDate &&
    draft.dueDate &&
    draft.startDate > draft.dueDate
  )
    errors.dueDate = "Deadline cannot be before the planned date.";
  return errors;
}

export function draftIsDirty(draft: CaptureDraft, base: CaptureDraft) {
  return (Object.keys(base) as (keyof CaptureDraft)[]).some(
    (key) => draft[key] !== base[key]
  );
}
