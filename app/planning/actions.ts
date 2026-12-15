"use server";

import { revalidateWorkspace } from "@/lib/revalidation";
import { requireOwnerAction } from "@/lib/auth/web-session";
import { ValidationError } from "@/lib/domain/dates";
import { planAssignment, planTask } from "@/features/planning/plan-service";
import { formatDayShort } from "@/lib/workbench-context";
import type { UndoRecord } from "@/lib/undo";

export type PlanResult =
  | {
      ok: true;
      title: string;
      /** What happened, in words, ending with a colon so the toast can follow it with the title. */
      verb: string;
      undo: UndoRecord | null;
    }
  | { ok: false; message: string };

/**
 * Plans, reschedules or unplans one task through its start date. Planning
 * never changes the deadline; an invalid reschedule is refused with a message.
 * An empty `startDate` clears the planned date (back to the backlog).
 */
export async function planTaskAction(form: FormData): Promise<PlanResult> {
  await requireOwnerAction();
  const taskId = String(form.get("id") ?? "");
  const startDate = String(form.get("startDate") ?? "").trim();
  try {
    const result = await planTask(taskId, startDate || null);
    if (!result) return { ok: false, message: "This task no longer exists." };
    if (!result.ok)
      return {
        ok: false,
        message: `Could not plan "${result.title}". ${result.message}`
      };
    revalidateWorkspace();
    const { from, to } = result;
    const verb =
      from === to
        ? to
          ? `Already planned for ${formatDayShort(to)}:`
          : "Already in the backlog:"
        : to === null
          ? "Moved to the backlog:"
          : from === null
            ? `Planned for ${formatDayShort(to)}:`
            : `Rescheduled to ${formatDayShort(to)}:`;
    return { ok: true, title: result.title, verb, undo: result.undo };
  } catch (error) {
    if (error instanceof ValidationError)
      return {
        ok: false,
        message: error.fields.startDate ?? "Choose a real date to plan for."
      };
    return {
      ok: false,
      message: "Could not plan this task. Please try again."
    };
  }
}

/**
 * Plans, reschedules or unplans one assignment through its start date, with the
 * same rules and wording as a task. There is no undo record: browser-session
 * undo covers tasks only, so the desk confirms the change in words instead.
 */
export async function planAssignmentAction(
  form: FormData
): Promise<PlanResult> {
  await requireOwnerAction();
  const assignmentId = String(form.get("id") ?? "");
  const startDate = String(form.get("startDate") ?? "").trim();
  try {
    const result = await planAssignment(assignmentId, startDate || null);
    if (!result)
      return { ok: false, message: "This assignment no longer exists." };
    if (!result.ok)
      return {
        ok: false,
        message: `Could not plan "${result.title}". ${result.message}`
      };
    revalidateWorkspace();
    const { from, to } = result;
    const verb =
      from === to
        ? to
          ? `Already planned for ${formatDayShort(to)}:`
          : "Already unplanned:"
        : to === null
          ? "Start date cleared:"
          : from === null
            ? `Planned for ${formatDayShort(to)}:`
            : `Rescheduled to ${formatDayShort(to)}:`;
    return { ok: true, title: result.title, verb, undo: null };
  } catch (error) {
    if (error instanceof ValidationError)
      return {
        ok: false,
        message: error.fields.startDate ?? "Choose a real date to plan for."
      };
    return {
      ok: false,
      message: "Could not plan this assignment. Please try again."
    };
  }
}
