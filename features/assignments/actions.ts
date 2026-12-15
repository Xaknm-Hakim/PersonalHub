"use server";

import { revalidateWorkspace } from "@/lib/revalidation";
import { redirect } from "next/navigation";
import { ValidationError } from "@/lib/domain/dates";
import { mutationSuccess, type MutationResult } from "@/lib/mutations";
import { submittedValues, type SubmittedValues } from "@/lib/form-values";
import { safeInspectorReturn } from "@/lib/workbench-inspector";
import { requireOwnerAction } from "@/lib/auth/web-session";
import {
  completeAssignment,
  createAssignment,
  deleteAssignment,
  type AssignmentInput,
  updateAssignment
} from "@/features/assignments/service";

export type AssignmentFormState = {
  ok?: boolean;
  message?: string;
  fields?: Record<string, string>;
  resultId?: string;
  /** The submitted values, returned on failure so the form keeps the draft. */
  values?: SubmittedValues;
};
const value = (form: FormData, name: string) => String(form.get(name) ?? "");
const values = (form: FormData) =>
  ({
    courseCode: value(form, "courseCode"),
    courseName: value(form, "courseName"),
    title: value(form, "title"),
    description: value(form, "description") || null,
    type: value(form, "type") || "assignment",
    status: value(form, "status") || "not_started",
    priority: value(form, "priority") || "medium",
    startDate: value(form, "startDate"),
    deadline: value(form, "deadline"),
    tagIds: form.getAll("tagIds").map(String)
  }) as AssignmentInput;

const fail = (error: unknown, form: FormData): AssignmentFormState =>
  error instanceof ValidationError
    ? {
        message: error.message,
        fields: error.fields,
        values: submittedValues(form)
      }
    : {
        message: "Could not save this assignment. Please try again.",
        values: submittedValues(form)
      };
export async function createAssignmentAction(
  _: AssignmentFormState,
  form: FormData
): Promise<AssignmentFormState> {
  await requireOwnerAction();
  try {
    await createAssignment(values(form));
    revalidateWorkspace();
    return mutationSuccess("Assignment created.");
  } catch (error) {
    return fail(error, form);
  }
}
export async function updateAssignmentAction(
  _: AssignmentFormState,
  form: FormData
): Promise<AssignmentFormState> {
  await requireOwnerAction();
  try {
    if (!(await updateAssignment(value(form, "id"), values(form))))
      return { message: "This assignment no longer exists." };
    revalidateWorkspace();
    return mutationSuccess("Assignment saved.");
  } catch (error) {
    return fail(error, form);
  }
}
export async function completeAssignmentAction(
  form: FormData
): Promise<MutationResult> {
  await requireOwnerAction();
  try {
    if (!(await completeAssignment(value(form, "id"))))
      return { ok: false, message: "This assignment no longer exists." };
    revalidateWorkspace();
    return mutationSuccess("Assignment completed.");
  } catch {
    return {
      ok: false,
      message: "Could not complete this assignment. Please try again."
    };
  }
}
export async function deleteAssignmentAction(
  form: FormData
): Promise<MutationResult> {
  await requireOwnerAction();
  try {
    if (!(await deleteAssignment(value(form, "id"))))
      return { ok: false, message: "This assignment no longer exists." };
    revalidateWorkspace();
    return mutationSuccess();
  } catch {
    return {
      ok: false,
      message: "Could not delete this assignment. Please try again."
    };
  }
}

/**
 * Deletes from the Workbench inspector. On success the server redirects back to
 * the list the inspector was opened from, so the removed item's ?edit= never
 * re-renders. Deletion is permanent and confirmed in the browser first.
 */
export async function deleteAssignmentFromInspectorAction(
  form: FormData
): Promise<MutationResult> {
  const result = await deleteAssignmentAction(form);
  if (!result.ok) return result;
  redirect(
    safeInspectorReturn(String(form.get("returnTo") ?? ""), "/assignments")
  );
}
