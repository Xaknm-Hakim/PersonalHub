"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidateWorkspace } from "@/lib/revalidation";
import { ValidationError } from "@/lib/domain/dates";
import { mutationSuccess, type MutationResult } from "@/lib/mutations";
import { requireOwnerAction } from "@/lib/auth/web-session";
import {
  captureTask,
  completeTask,
  completeTaskWithUndo,
  createTask,
  deleteTask,
  reopenTaskWithUndo,
  updateTask,
  updateTaskWithUndo
} from "@/features/tasks/service";
import { applyTaskUndo, type UndoOutcome } from "@/features/tasks/undo";
import { safeInspectorReturn } from "@/lib/workbench-inspector";
import { parseUndoRecord, type UndoRecord } from "@/lib/undo";
export type FormState = {
  ok?: boolean;
  message?: string;
  fields?: Record<string, string>;
  resultId?: string;
  values?: Record<string, string | string[]>;
  /** Set by the Workbench editor when the edit changed an undoable field. */
  undo?: UndoRecord | null;
  /** Changed fields that undo does not restore, such as description, project and tags. */
  notRestored?: string[];
};
const value = (form: FormData, name: string) => String(form.get(name) ?? "");
const taskValues = (form: FormData) =>
  ({
    title: value(form, "title"),
    description: value(form, "description"),
    status: value(form, "status") || "todo",
    priority: value(form, "priority") || "medium",
    startDate: value(form, "startDate"),
    dueDate: value(form, "dueDate"),
    projectId: value(form, "projectId") || null,
    tagIds: form.getAll("tagIds").map(String)
  }) as Parameters<typeof createTask>[0];

function failure(error: unknown, form: FormData): FormState {
  const values = Object.fromEntries(
    [...new Set(form.keys())].map((name) => {
      const all = form.getAll(name).map(String);
      return [name, all.length > 1 ? all : (all[0] ?? "")];
    })
  );
  return error instanceof ValidationError
    ? { fields: error.fields, message: error.message, values }
    : { message: "Could not save this task. Please try again.", values };
}
export async function quickCaptureTaskAction(
  _previous: FormState,
  form: FormData
): Promise<FormState> {
  await requireOwnerAction();
  try {
    const task = await captureTask({
      title: value(form, "title"),
      dueDate: value(form, "dueDate")
    });
    // Without this the task list on /tasks keeps showing stale results until
    // the user reloads or navigates, which is where filters used to get lost.
    revalidateWorkspace();
    return { ok: true, message: "Task added.", resultId: task.id };
  } catch (error) {
    return failure(error, form);
  }
}
export async function createTaskAction(
  _previous: FormState,
  form: FormData
): Promise<FormState> {
  await requireOwnerAction();
  try {
    await createTask(taskValues(form));
    revalidateWorkspace();
    return mutationSuccess("Task created.");
  } catch (error) {
    return failure(error, form);
  }
}
export async function updateTaskAction(
  _previous: FormState,
  form: FormData
): Promise<FormState> {
  await requireOwnerAction();
  try {
    if (!(await updateTask(value(form, "id"), taskValues(form))))
      return { message: "This task no longer exists." };
    revalidateWorkspace();
    return mutationSuccess("Task saved.");
  } catch (error) {
    return failure(error, form);
  }
}
/** Workbench inspector save: the same validation as updateTaskAction, plus an undo record. */
export async function updateTaskWithUndoAction(
  _previous: FormState,
  form: FormData
): Promise<FormState> {
  await requireOwnerAction();
  try {
    const result = await updateTaskWithUndo(
      value(form, "id"),
      taskValues(form)
    );
    if (!result) return { message: "This task no longer exists." };
    revalidateWorkspace();
    return {
      ...mutationSuccess("Task saved."),
      undo: result.undo,
      notRestored: result.notRestored
    };
  } catch (error) {
    return failure(error, form);
  }
}
export async function completeTaskAction(
  form: FormData
): Promise<MutationResult> {
  await requireOwnerAction();
  try {
    if (!(await completeTask(value(form, "id"))))
      return { ok: false, message: "This task no longer exists." };
    revalidateWorkspace();
    return mutationSuccess();
  } catch {
    return {
      ok: false,
      message: "Could not complete this task. Please try again."
    };
  }
}
export type CompleteTaskResult =
  | { ok: true; resultId: string; message?: string; undo: UndoRecord | null }
  | { ok: false; message: string; resultId?: never };

/** Completes a task from the Workbench and returns the undo record for the toast. */
export async function completeTaskWithUndoAction(
  form: FormData
): Promise<CompleteTaskResult> {
  await requireOwnerAction();
  try {
    const result = await completeTaskWithUndo(value(form, "id"));
    if (!result) return { ok: false, message: "This task no longer exists." };
    revalidateWorkspace();
    return { ok: true, resultId: randomUUID(), undo: result.undo };
  } catch {
    return {
      ok: false,
      message: "Could not complete this task. Please try again."
    };
  }
}

/** Reopens a done or cancelled task from the Workbench and returns its undo record. */
export async function reopenTaskWithUndoAction(
  form: FormData
): Promise<CompleteTaskResult> {
  await requireOwnerAction();
  try {
    const result = await reopenTaskWithUndo(value(form, "id"));
    if (!result) return { ok: false, message: "This task no longer exists." };
    revalidateWorkspace();
    return { ok: true, resultId: randomUUID(), undo: result.undo };
  } catch {
    return {
      ok: false,
      message: "Could not reopen this task. Please try again."
    };
  }
}

const undoMessages: Record<Exclude<UndoOutcome, "restored">, string> = {
  conflict: "This task changed after that action, so the undo was not applied.",
  invalid:
    "Undoing this would leave the task with a start date after its deadline, so it was not applied.",
  missing: "This task no longer exists."
};

/**
 * Applies an undo record sent back by the browser. The record is untrusted
 * input: it is validated before use, and the write is conditional on the row.
 */
export async function undoTaskAction(record: unknown): Promise<MutationResult> {
  await requireOwnerAction();
  let parsed: UndoRecord;
  try {
    parsed = parseUndoRecord(record);
  } catch {
    return { ok: false, message: "This change can no longer be undone." };
  }
  try {
    const outcome = await applyTaskUndo(parsed);
    if (outcome === "restored") {
      revalidateWorkspace();
      return mutationSuccess("Change undone.");
    }
    return { ok: false, message: undoMessages[outcome] };
  } catch {
    return { ok: false, message: "Could not undo. Please try again." };
  }
}

export async function deleteTaskAction(
  form: FormData
): Promise<MutationResult> {
  await requireOwnerAction();
  try {
    if (!(await deleteTask(value(form, "id"))))
      return { ok: false, message: "This task no longer exists." };
    revalidateWorkspace();
    return mutationSuccess();
  } catch {
    return {
      ok: false,
      message: "Could not delete this task. Please try again."
    };
  }
}

/** Only a path inside a Workbench workspace, so a return link can never leave the app. */
function safeTasksReturn(value: string | null): string {
  return safeInspectorReturn(value, "/tasks");
}

/**
 * Deletes from the contextual editor. On success the server redirects back to
 * the list it came from, so the removed task's ?edit= never re-renders.
 */
export async function deleteTaskFromEditorAction(
  form: FormData
): Promise<MutationResult> {
  const result = await deleteTaskAction(form);
  if (!result.ok) return result;
  redirect(safeTasksReturn(form.get("returnTo") as string | null));
}
