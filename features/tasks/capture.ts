import { priorities } from "@/lib/domain/status";

/** Raw values from the global capture form. All are strings; empty means not set. */
export type CaptureFormValues = {
  title?: string;
  startDate?: string;
  dueDate?: string;
  priority?: string;
  projectId?: string;
};

export type CaptureInput = {
  title: string;
  status: "todo";
  priority: string;
  startDate: string | null;
  dueDate: string | null;
  projectId: string | null;
};

const blank = (value: string | undefined) => (value ?? "").trim() || null;

/**
 * Builds the exact object createTask validates. Nothing is defaulted here: an
 * empty date stays null (never today), so an undated capture lands in the Inbox
 * under the existing rule (no start date and no deadline). The title is passed
 * through untouched so createTask's own rules (required, 300 characters) apply.
 * Unknown fields are never copied, because createTask is strict.
 */
export function buildCaptureInput(values: CaptureFormValues): CaptureInput {
  return {
    title: values.title ?? "",
    status: "todo",
    priority: blank(values.priority) ?? "medium",
    startDate: blank(values.startDate),
    dueDate: blank(values.dueDate),
    projectId: blank(values.projectId)
  };
}

export type CaptureLanding = "inbox" | "planned" | "deadline" | "both";

/** Where a captured task shows up first, for the confirmation message. */
export function captureLanding(input: {
  startDate: string | null;
  dueDate: string | null;
}): CaptureLanding {
  if (input.startDate && input.dueDate) return "both";
  if (input.startDate) return "planned";
  if (input.dueDate) return "deadline";
  return "inbox";
}

export const captureLandingMessage: Record<CaptureLanding, string> = {
  inbox: "Added to Inbox.",
  planned: "Task added with a planned date.",
  deadline: "Task added with a deadline.",
  both: "Task added with a planned date and a deadline."
};

export const capturePriorities = priorities;
